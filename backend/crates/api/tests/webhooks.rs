//! Signed outbound webhooks end to end (ADR 0028). A local receiver stands in for the
//! customer's endpoint, so these tests turn on the permissive egress policy; the SSRF refusals
//! are tested with the strict one. Requires Docker.

mod common;

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing::post;
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tm_api::egress::EgressPolicy;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, webhooks, AppState};
use tm_storage::NamedFields;
use tower::ServiceExt;

/// What the receiver saw: headers and body of each call.
type Seen = Arc<Mutex<Vec<(axum::http::HeaderMap, Vec<u8>)>>>;

/// A receiver answering `status`; returns its URL and what it received.
async fn receiver(status: u16) -> (String, Seen) {
    let seen: Seen = Arc::default();
    let s = seen.clone();
    let app = Router::new().route(
        "/hook",
        post(
            move |headers: axum::http::HeaderMap, body: axum::body::Bytes| {
                let s = s.clone();
                async move {
                    s.lock().unwrap().push((headers, body.to_vec()));
                    StatusCode::from_u16(status).unwrap()
                }
            },
        ),
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/hook", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (url, seen)
}

/// The app's store behind a router and state with the given egress policy.
fn app_with(app: &common::App, allow_private: bool) -> (Router, AppState) {
    let secrets = Arc::new(SecretStore::from_bytes(&[9u8; 32], KeySource::Configured).unwrap());
    let state =
        AppState::new(app.store.clone(), None, secrets).with_egress(EgressPolicy { allow_private });
    (router(state.clone(), auth_mode(None)), state)
}

async fn call(
    router: &Router,
    method: &str,
    path: &str,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
        .unwrap();
    let res = router.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn a_delivery_is_signed_and_carries_ids_and_counts_only() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (router, state) = app_with(&app, true);
    let (url, seen) = receiver(200).await;

    let (st, hook) = call(
        &router,
        "POST",
        &format!("/projects/{}/webhooks", t.project),
        Some(json!({ "name": "CI", "url": url, "events": ["testCases.generated"] })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{hook}");
    let secret = hook["secret"].as_str().unwrap().to_owned();
    assert!(secret.starts_with("whsec_"));
    let id = hook["id"].as_str().unwrap();

    // The secret is shown once: reads never contain it.
    let (_, read) = call(
        &router,
        "GET",
        &format!("/projects/{}/webhooks/{id}", t.project),
        None,
    )
    .await;
    let (_, list) = call(
        &router,
        "GET",
        &format!("/projects/{}/webhooks", t.project),
        None,
    )
    .await;
    assert!(!read.to_string().contains("secret") && !list.to_string().contains(&secret));

    // Generating and saving test cases queues the event; the worker sends it.
    let (st, gen) = call(
        &router,
        "POST",
        &format!("/models/{}/generate", t.model),
        Some(json!({ "criterion": "transition", "save": true })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{gen}");
    assert_eq!(webhooks::deliver_due(&state).await, 1);

    let calls = seen.lock().unwrap().clone();
    assert_eq!(calls.len(), 1);
    let (headers, body) = &calls[0];
    assert_eq!(headers["x-tm-event"], "testCases.generated");
    let signature = headers["x-tm-signature"].to_str().unwrap();
    let (t_part, v1) = signature.split_once(',').unwrap();
    let timestamp: i64 = t_part.strip_prefix("t=").unwrap().parse().unwrap();
    assert_eq!(
        v1,
        webhooks::signature(&secret, timestamp, body),
        "signature over t.body"
    );
    let payload: Value = serde_json::from_slice(body).unwrap();
    assert_eq!(payload["event"], "testCases.generated");
    assert_eq!(payload["projectId"], t.project.to_string());
    assert_eq!(payload["data"]["modelId"], t.model.to_string());
    assert_eq!(payload["data"]["count"], 1);
    // Ids and counts only: no test case names or steps.
    assert!(!payload.to_string().contains("Start"), "{payload}");

    let (_, deliveries) = call(
        &router,
        "GET",
        &format!("/projects/{}/webhooks/{id}/deliveries", t.project),
        None,
    )
    .await;
    assert_eq!(deliveries[0]["status"], "succeeded");
    assert_eq!(deliveries[0]["httpStatus"], 200);

    // A hook not subscribed to an event gets nothing; a disabled one neither.
    assert_eq!(webhooks::deliver_due(&state).await, 0);
    let (st, _) = call(
        &router,
        "PUT",
        &format!("/projects/{}/webhooks/{id}", t.project),
        Some(json!({ "name": "CI", "url": url, "events": ["testCases.generated"], "enabled": false })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    call(
        &router,
        "POST",
        &format!("/models/{}/generate", t.model),
        Some(json!({ "criterion": "state", "save": true })),
    )
    .await;
    assert_eq!(webhooks::deliver_due(&state).await, 0);
}

#[tokio::test]
async fn failures_retry_with_backoff_then_give_up_and_a_test_pings() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (router, state) = app_with(&app, true);
    let (url, seen) = receiver(500).await;
    let (_, hook) = call(
        &router,
        "POST",
        &format!("/projects/{}/webhooks", t.project),
        Some(json!({ "name": "Broken", "url": url, "events": ["results.imported"] })),
    )
    .await;
    let id = hook["id"].as_str().unwrap();
    let base = format!("/projects/{}/webhooks/{id}", t.project);

    let (st, queued) = call(&router, "POST", &format!("{base}/test"), None).await;
    assert_eq!(st, StatusCode::ACCEPTED, "{queued}");
    assert_eq!(queued["event"], "ping");
    assert_eq!(webhooks::deliver_due(&state).await, 1);
    let (_, d) = call(&router, "GET", &format!("{base}/deliveries"), None).await;
    assert_eq!(
        (d[0]["status"].as_str(), d[0]["attempts"].as_i64()),
        (Some("pending"), Some(1))
    );
    assert!(d[0]["lastError"].as_str().unwrap().contains("500"));
    // Backed off: not due again yet.
    assert_eq!(webhooks::deliver_due(&state).await, 0);
    assert_eq!(seen.lock().unwrap().len(), 1);

    // After the last attempt it is given up.
    let delivery = queued["id"].as_str().unwrap();
    for attempt in 2..=tm_storage::MAX_ATTEMPTS {
        sqlx::query("UPDATE webhook_deliveries SET next_attempt_at = now() WHERE id = $1::uuid")
            .bind(delivery)
            .execute(&pool(&app).await)
            .await
            .unwrap();
        assert_eq!(webhooks::deliver_due(&state).await, 1, "attempt {attempt}");
    }
    let (_, d) = call(&router, "GET", &format!("{base}/deliveries"), None).await;
    assert_eq!(
        (d[0]["status"].as_str(), d[0]["attempts"].as_i64()),
        (Some("failed"), Some(5))
    );
}

async fn pool(app: &common::App) -> sqlx::PgPool {
    // The tests' databases are on the shared server; reconnect to this one by its URL.
    sqlx::PgPool::connect(&app.url).await.unwrap()
}

#[tokio::test]
async fn private_and_non_https_urls_are_refused_with_the_strict_policy() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (router, _) = app_with(&app, false);
    let path = format!("/projects/{}/webhooks", t.project);
    for bad in [
        "http://hooks.example.com/x",
        "https://127.0.0.1/x",
        "https://localhost/x",
        "https://[::1]/x",
        "https://169.254.169.254/latest/meta-data/",
        "https://10.0.0.1/x",
        "https://192.168.1.10/x",
        "https://2130706433/x",
        "https://user:pw@hooks.example.com/x",
        "ftp://hooks.example.com/x",
    ] {
        let (st, v) = call(
            &router,
            "POST",
            &path,
            Some(json!({ "name": "x", "url": bad, "events": ["results.imported"] })),
        )
        .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{bad}: {v}");
    }
    // Bad events and an empty list are refused too.
    for events in [json!([]), json!(["nope"])] {
        let (st, _) = call(
            &router,
            "POST",
            &path,
            Some(json!({ "name": "x", "url": "https://example.com/h", "events": events })),
        )
        .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
    }
    let (_, list) = call(&router, "GET", &path, None).await;
    assert_eq!(list, json!([]));
}

#[tokio::test]
async fn webhooks_stay_inside_their_tenant_and_project() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "someone-else").await;
    let other_project = app
        .store
        .create_project(
            "dev",
            NamedFields {
                name: "Other".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    let (router, _) = app_with(&app, true);
    let (url, _) = receiver(200).await;
    let body = json!({ "name": "CI", "url": url, "events": ["results.imported"] });

    let (_, hook) = call(
        &router,
        "POST",
        &format!("/projects/{}/webhooks", mine.project),
        Some(body.clone()),
    )
    .await;
    let id = hook["id"].as_str().unwrap();

    // Another tenant's project: not found for every operation.
    for (method, path) in [
        ("GET", format!("/projects/{}/webhooks", theirs.project)),
        ("POST", format!("/projects/{}/webhooks", theirs.project)),
    ] {
        let (st, _) = call(&router, method, &path, Some(body.clone())).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{method} {path}");
    }
    // My webhook through another project of mine, or through another tenant's: not found.
    for project in [other_project, theirs.project] {
        for (method, suffix) in [
            ("GET", ""),
            ("PUT", ""),
            ("DELETE", ""),
            ("POST", "/rotate-secret"),
            ("POST", "/test"),
            ("GET", "/deliveries"),
        ] {
            let (st, _) = call(
                &router,
                method,
                &format!("/projects/{project}/webhooks/{id}{suffix}"),
                Some(body.clone()),
            )
            .await;
            assert_eq!(st, StatusCode::NOT_FOUND, "{method} {suffix} via {project}");
        }
    }
    // Rotating gives a new secret and invalidates the old one for later deliveries.
    let (st, rotated) = call(
        &router,
        "POST",
        &format!("/projects/{}/webhooks/{id}/rotate-secret", mine.project),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_ne!(rotated["secret"], hook["secret"]);
    let (st, _) = call(
        &router,
        "DELETE",
        &format!("/projects/{}/webhooks/{id}", mine.project),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NO_CONTENT);
}
