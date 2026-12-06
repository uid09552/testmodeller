//! Issue tracker connection, tickets and sync (ADR 0048). A local server stands in for Jira and
//! Azure DevOps, so these tests turn on the permissive egress policy.

mod common;

use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tm_api::egress::EgressPolicy;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, AppState};
use tower::ServiceExt;

/// A request the fake tracker saw: method, path and query, authorization header, body.
type Seen = Arc<Mutex<Vec<(String, String, String, String)>>>;

struct Fake {
    base: String,
    seen: Seen,
    /// The status the tracker reports for every ticket.
    state: Arc<Mutex<String>>,
}

/// Numbers the tickets the fake creates, so each has its own key.
static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

/// A fake that speaks both Jira and Azure DevOps.
async fn fake() -> Fake {
    let seen: Seen = Arc::default();
    let state = Arc::new(Mutex::new("To Do".to_owned()));
    let (s, st) = (seen.clone(), state.clone());
    let app = Router::new().fallback(move |req: Request<Body>| {
        let (s, st) = (s.clone(), st.clone());
        async move {
            let method = req.method().to_string();
            let uri = req.uri().to_string();
            let auth = req
                .headers()
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .unwrap_or_default()
                .to_owned();
            let body = String::from_utf8(
                req.into_body().collect().await.unwrap().to_bytes().to_vec(),
            )
            .unwrap();
            s.lock().unwrap().push((method.clone(), uri.clone(), auth, body));
            let name = st.lock().unwrap().clone();
            let done = name == "Done";
            let (code, answer) = match (method.as_str(), uri.as_str()) {
                ("POST", u) if u.contains("/rest/api/") => {
                    let n = NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                    (201, json!({"id": "10", "key": format!("SEC-{n}")}))
                }
                ("GET", u) if u.contains("/rest/api/") && u.contains("/issue/") => (
                    200,
                    json!({"key": u.rsplit('/').next().unwrap().split('?').next().unwrap(), "fields": {"status": {"name": name,
                        "statusCategory": {"key": if done { "done" } else { "new" }}}}}),
                ),
                ("POST", u) if u.contains("_apis/wit/workitems/$") => (
                    200,
                    json!({"id": 1000 + NEXT.fetch_add(1, std::sync::atomic::Ordering::SeqCst),
                        "fields": {"System.State": name}}),
                ),
                ("GET", u) if u.contains("_apis/wit/workitems/") => (
                    200,
                    json!({"id": u.split("workitems/").nth(1).unwrap().split('?').next().unwrap()
                        .parse::<i64>().unwrap(), "fields": {"System.State": name}}),
                ),
                ("GET", _) => (200, json!({})),
                _ => (404, json!({})),
            };
            (StatusCode::from_u16(code).unwrap(), answer.to_string())
        }
    });
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    Fake { base, seen, state }
}

fn app_with(app: &common::App) -> Router {
    let secrets = Arc::new(SecretStore::from_bytes(&[9u8; 32], KeySource::Configured).unwrap());
    let state = AppState::new(app.store.clone(), None, secrets).with_egress(EgressPolicy {
        allow_private: true,
    });
    router(state, auth_mode(None))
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

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

struct Setup {
    project: uuid::Uuid,
    base: String,
    threat: String,
    control: String,
}

async fn setup(app: &common::App, r: &Router, tenant: &str) -> Setup {
    let t = common::tree(&app.store, tenant).await;
    let (_, tm) = call(
        r,
        "POST",
        &format!("/projects/{}/threat-model", t.project),
        Some(json!({"name": "TM"})),
    )
    .await;
    let base = format!("/threat-models/{}", id(&tm));
    let (_, comp) = call(
        r,
        "POST",
        &format!("{base}/components"),
        Some(json!({"name": "API", "type": "api"})),
    )
    .await;
    let (_, threat) = call(
        r,
        "POST",
        &format!("{base}/threats"),
        Some(json!({"title": "Account takeover", "category": "spoofing",
            "scenario": "Stolen password", "targets": [{"kind": "component", "id": id(&comp)}]})),
    )
    .await;
    let (_, control) = call(
        r,
        "POST",
        &format!("{base}/controls"),
        Some(json!({"name": "MFA", "type": "preventive", "category": "identity-access"})),
    )
    .await;
    Setup {
        project: t.project,
        base,
        threat: id(&threat),
        control: id(&control),
    }
}

fn connection(provider: &str, base: &str) -> Value {
    match provider {
        "azure-devops" => json!({"provider": provider, "baseUrl": base,
            "projectKey": "My Project", "issueType": "Task", "secret": "the-pat"}),
        "jira-cloud" => json!({"provider": provider, "baseUrl": base, "projectKey": "SEC",
            "username": "me@example.com", "secret": "the-token"}),
        _ => json!({"provider": provider, "baseUrl": base, "projectKey": "SEC",
            "secret": "the-pat"}),
    }
}

async fn run(provider: &str) {
    let app = common::app().await;
    let r = app_with(&app);
    let f = fake().await;
    let s = setup(&app, &r, "dev").await;
    let tracker = format!("/projects/{}/tracker", s.project);

    // No connection yet; creating one shows the hook path once and never the secret.
    assert_eq!(
        call(&r, "GET", &tracker, None).await.0,
        StatusCode::NOT_FOUND
    );
    let (st, v) = call(&r, "PUT", &tracker, Some(connection(provider, &f.base))).await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    let hook = v["hookPath"].as_str().unwrap().to_owned();
    let (_, v) = call(&r, "GET", &tracker, None).await;
    assert_eq!(v["hasSecret"], true);
    assert!(!v.to_string().contains("the-pat") && !v.to_string().contains("the-token"));
    assert!(v.get("hookPath").is_none(), "the token is shown once");

    // Replacing without a secret keeps the stored one.
    let mut again = connection(provider, &f.base);
    again.as_object_mut().unwrap().remove("secret");
    assert_eq!(
        call(&r, "PUT", &tracker, Some(again)).await.0,
        StatusCode::OK
    );

    let (_, t) = call(&r, "POST", &format!("{tracker}/test"), None).await;
    assert_eq!(t["ok"], true, "{t}");

    // A ticket for a threat; the second one for the same threat is a conflict.
    let (st, ticket) = call(
        &r,
        "POST",
        &format!("{tracker}/tickets"),
        Some(json!({"kind": "threat", "targetId": s.threat})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{ticket}");
    assert_eq!(ticket["done"], false);
    assert_eq!(ticket["threatId"], s.threat);
    assert_eq!(
        call(
            &r,
            "POST",
            &format!("{tracker}/tickets"),
            Some(json!({"kind": "threat", "targetId": s.threat}))
        )
        .await
        .0,
        StatusCode::CONFLICT
    );

    // The tracker saw the right credentials and the threat's text.
    {
        let seen = f.seen.lock().unwrap();
        let create = seen.iter().find(|(m, ..)| m == "POST").unwrap();
        assert!(create.3.contains("THR-1: Account takeover"), "{}", create.3);
        assert!(create.3.contains("Stolen password"));
        assert!(create.2.starts_with(if provider == "jira-server" {
            "Bearer "
        } else {
            "Basic "
        }));
    }

    // A control's ticket; the tracker finishes both; sync implements the control, never verifies.
    let (st, _) = call(
        &r,
        "POST",
        &format!("{tracker}/tickets"),
        Some(json!({"kind": "control", "targetId": s.control})),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED);
    *f.state.lock().unwrap() = "Done".into();
    let (st, sync) = call(&r, "POST", &format!("{tracker}/sync"), None).await;
    assert_eq!(st, StatusCode::OK, "{sync}");
    assert_eq!(sync["checked"], 2, "{sync}");
    assert_eq!(sync["controlsImplemented"], 1, "{sync}");
    let (_, c) = call(
        &r,
        "GET",
        &format!("{}/controls/{}", s.base, s.control),
        None,
    )
    .await;
    assert_eq!(c["status"], "implemented", "{c}");
    let (_, list) = call(&r, "GET", &format!("{tracker}/tickets"), None).await;
    assert!(list.as_array().unwrap().iter().all(|t| t["done"] == true));

    // The inbound hook: a wrong token is not found; the right one re-reads the ticket.
    let wrong = hook.replace("tmh_", "tmh_0");
    assert_eq!(
        call(&r, "POST", &wrong, Some(json!({}))).await.0,
        StatusCode::NOT_FOUND
    );
    *f.state.lock().unwrap() = "To Do".into();
    let (_, tickets) = call(&r, "GET", &format!("{tracker}/tickets"), None).await;
    let first = tickets[0]["externalId"].as_str().unwrap().to_owned();
    let payload = if provider == "azure-devops" {
        json!({"resource": {"workItemId": first.parse::<i64>().unwrap()}})
    } else {
        json!({"issue": {"key": first}})
    };
    assert_eq!(
        call(&r, "POST", &hook, Some(payload)).await.0,
        StatusCode::NO_CONTENT
    );
    let (_, list) = call(&r, "GET", &format!("{tracker}/tickets"), None).await;
    let by_kind = |k: &str| {
        list.as_array()
            .unwrap()
            .iter()
            .find(|t| t.get(k).is_some())
            .unwrap()["done"]
            .clone()
    };
    assert_eq!(by_kind("threatId"), false, "{list}");
    assert_eq!(
        by_kind("controlId"),
        true,
        "only the named ticket is read again"
    );

    // Deleting the connection keeps the tickets as links.
    assert_eq!(
        call(&r, "DELETE", &tracker, None).await.0,
        StatusCode::NO_CONTENT
    );
    let (_, list) = call(&r, "GET", &format!("{tracker}/tickets"), None).await;
    assert_eq!(list.as_array().unwrap().len(), 2);
}

#[tokio::test]
async fn jira_cloud_tickets_are_created_and_synced() {
    run("jira-cloud").await;
}

#[tokio::test]
async fn jira_data_center_tickets_are_created_and_synced() {
    run("jira-server").await;
}

#[tokio::test]
async fn azure_devops_tickets_are_created_and_synced_with_a_pat() {
    run("azure-devops").await;
}

#[tokio::test]
async fn a_strict_egress_policy_refuses_a_private_tracker_address() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (st, v) = app
        .send(
            "PUT",
            &format!("/projects/{}/tracker", t.project),
            Some(connection("jira-server", "https://127.0.0.1")),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{v}");
    let (st, _) = app
        .send(
            "PUT",
            &format!("/projects/{}/tracker", t.project),
            Some(
                json!({"provider": "jira-cloud", "baseUrl": "https://x.example.com",
                "projectKey": "S", "secret": "t"}),
            ),
        )
        .await;
    assert_eq!(
        st,
        StatusCode::UNPROCESSABLE_ENTITY,
        "Jira Cloud needs the e-mail"
    );
}

/// AGENTS.md rule 10: the target of a ticket arrives in the body; another tenant's threat or
/// control, or one of another project, reads as not found.
#[tokio::test]
async fn ticket_targets_of_another_tenant_or_project_are_not_found() {
    let app = common::app().await;
    let r = app_with(&app);
    let f = fake().await;
    let mine = setup(&app, &r, "dev").await;
    let theirs = setup(&app, &r, "dev").await;
    let pool = sqlx::PgPool::connect(&app.url).await.unwrap();
    sqlx::query("UPDATE projects SET tenant_id = 'someone-else' WHERE id = $1")
        .bind(theirs.project)
        .execute(&pool)
        .await
        .unwrap();
    let tracker = format!("/projects/{}/tracker", mine.project);
    assert_eq!(
        call(
            &r,
            "PUT",
            &tracker,
            Some(connection("jira-server", &f.base))
        )
        .await
        .0,
        StatusCode::CREATED
    );
    for (kind, target) in [("threat", &theirs.threat), ("control", &theirs.control)] {
        let (st, v) = call(
            &r,
            "POST",
            &format!("{tracker}/tickets"),
            Some(json!({"kind": kind, "targetId": target})),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{kind}: {v}");
    }
    // The other tenant's project paths are not reachable either.
    for (m, p) in [
        ("GET", String::new()),
        ("POST", "/test".into()),
        ("POST", "/sync".into()),
        ("GET", "/tickets".into()),
    ] {
        let (st, _) = call(
            &r,
            m,
            &format!("/projects/{}/tracker{p}", theirs.project),
            None,
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{m} {p}");
    }
    assert!(
        f.seen.lock().unwrap().is_empty(),
        "nothing reached the tracker"
    );
}

/// A target of the same tenant but another project is refused by storage.
#[tokio::test]
async fn a_ticket_target_of_another_project_is_not_found() {
    let app = common::app().await;
    let r = app_with(&app);
    let f = fake().await;
    let a = setup(&app, &r, "dev").await;
    let b = setup(&app, &r, "dev").await;
    let tracker = format!("/projects/{}/tracker", a.project);
    call(
        &r,
        "PUT",
        &tracker,
        Some(connection("jira-server", &f.base)),
    )
    .await;
    let (st, v) = call(
        &r,
        "POST",
        &format!("{tracker}/tickets"),
        Some(json!({"kind": "threat", "targetId": b.threat})),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND, "{v}");
}
