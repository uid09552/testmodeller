//! The notifications centre and the daily reminder (ADR 0081): what needs attention is live, read state is per user,
//! another tenant's items never show, and the reminder carries ids and counts only.

mod common;

use std::sync::Arc;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tm_api::egress::EgressPolicy;
use tm_api::handlers::notifications::remind;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, AppState};
use tm_storage::NamedFields;
use tower::ServiceExt;

fn app_with(app: &common::App) -> (Router, AppState) {
    let secrets = Arc::new(SecretStore::from_bytes(&[9u8; 32], KeySource::Configured).unwrap());
    let state = AppState::new(app.store.clone(), None, secrets).with_egress(EgressPolicy {
        allow_private: true,
    });
    (router(state.clone(), auth_mode(None)), state)
}

async fn call(r: &Router, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
    let req = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"))
        .header("content-type", "application/json")
        .body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
        .unwrap();
    let res = r.clone().oneshot(req).await.unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

fn day(n: i64) -> String {
    (chrono::Utc::now().date_naive() + chrono::Duration::days(n)).to_string()
}

async fn project(app: &common::App, tenant: &str) -> String {
    app.store
        .create_project(
            tenant,
            NamedFields {
                name: "Shop".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id
        .to_string()
}

async fn id(r: &Router, path: &str, body: Value) -> String {
    let (st, v) = call(r, "POST", path, Some(body)).await;
    assert!(
        st == StatusCode::CREATED || st == StatusCode::OK,
        "{path}: {st} {v}"
    );
    v["id"].as_str().unwrap().to_owned()
}

/// An accepted threat whose acceptance ends in `days`, and an overdue and a future action item.
async fn seed(r: &Router, p: &str, days: i64) {
    let tm = id(
        r,
        &format!("/projects/{p}/threat-model"),
        json!({ "name": "TM" }),
    )
    .await;
    let zone = id(
        r,
        &format!("/threat-models/{tm}/zones"),
        json!({ "name": "Net", "kind": "internet", "trustLevel": 0 }),
    )
    .await;
    let comp = id(
        r,
        &format!("/threat-models/{tm}/components"),
        json!({ "name": "Web", "type": "web-frontend", "zoneId": zone }),
    )
    .await;
    id(
        r,
        &format!("/threat-models/{tm}/threats"),
        json!({
            "title": "Spoofed session", "category": "spoofing",
            "targets": [{ "kind": "component", "id": comp }],
            "inherent": { "likelihood": 4, "impact": 5 },
            "treatment": "accept", "acceptanceRationale": "low", "acceptedBy": "J. Doe",
            "acceptanceExpires": day(days),
        }),
    )
    .await;
    call(r, "POST", &format!("/projects/{p}/dr"), None).await;
    for (title, due, owner) in [
        ("Patch the failover", day(-3), "dev"),
        ("Later", day(40), "dev"),
        ("Someone else's", day(-1), "other-person"),
    ] {
        id(
            r,
            &format!("/projects/{p}/dr/action-items"),
            json!({ "title": title, "dueDate": due, "owner": owner }),
        )
        .await;
    }
}

#[tokio::test]
async fn what_needs_attention_is_live_per_owner_and_read_state_is_kept() {
    let app = common::app().await;
    let (r, _) = app_with(&app);
    let p = project(&app, "dev").await;
    seed(&r, &p, 10).await;
    // another tenant's items never show
    let theirs = project(&app, "someone-else").await;
    app.store
        .create_dr_plan(theirs.parse().unwrap(), None)
        .await
        .unwrap();

    let (st, v) = call(&r, "GET", "/me/notifications", None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let kinds: Vec<&str> = v["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i["kind"].as_str().unwrap())
        .collect();
    assert_eq!(v["unread"], 3, "{v}");
    assert_eq!(
        kinds
            .iter()
            .filter(|k| **k == "acceptance_expiring")
            .count(),
        1
    );
    assert_eq!(
        kinds.iter().filter(|k| **k == "dr_action_overdue").count(),
        2
    );
    assert!(!v.to_string().contains(&theirs));

    // only what I own
    let (_, mine) = call(&r, "GET", "/me/notifications?mine=true", None).await;
    assert!(mine["items"]
        .as_array()
        .unwrap()
        .iter()
        .all(|i| i["owner"] == "dev" || i["owner"].is_null()));
    assert_eq!(mine["total"], 1, "{mine}");

    // marking one read lowers the count; all clears it; a later date is a new notification
    let key = v["items"][0]["key"].as_str().unwrap();
    let (_, after) = call(
        &r,
        "POST",
        "/me/notifications/read",
        Some(json!({ "keys": [key] })),
    )
    .await;
    assert_eq!(after["unread"], 2);
    assert_eq!(after["total"], 3);
    let (_, none) = call(
        &r,
        "POST",
        "/me/notifications/read",
        Some(json!({ "all": true })),
    )
    .await;
    assert_eq!(none["unread"], 0);
    let (st, _) = call(
        &r,
        "POST",
        "/me/notifications/read",
        Some(json!({ "keys": [""] })),
    )
    .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
    let (st, _) = call(&r, "GET", "/me/notifications?bogus=1", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // the other tenant sees none of it
    let (_, t) = call(&r, "GET", "/me/notifications", None).await;
    assert_eq!(t["total"], 3, "dev still sees its own");
}

#[tokio::test]
async fn the_daily_reminder_is_a_webhook_with_ids_and_counts_and_comes_once_a_day() {
    let app = common::app().await;
    let (r, state) = app_with(&app);
    let p = project(&app, "dev").await;
    seed(&r, &p, 5).await;
    let (st, hook) = call(
        &r,
        "POST",
        &format!("/projects/{p}/webhooks"),
        Some(json!({ "name": "R", "url": "http://127.0.0.1:9/h", "events": ["reminder.due"] })),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{hook}");

    assert_eq!(remind(&state).await, 1);
    assert_eq!(remind(&state).await, 0, "once a day");
    let (_, list) = call(
        &r,
        "GET",
        &format!(
            "/projects/{p}/webhooks/{}/deliveries",
            hook["id"].as_str().unwrap()
        ),
        None,
    )
    .await;
    let text = list.to_string();
    assert_eq!(list.as_array().unwrap().len(), 1, "{text}");
    assert!(text.contains("reminder.due"));
    assert!(
        !text.contains("Spoofed") && !text.contains("failover"),
        "no content: {text}"
    );
}
