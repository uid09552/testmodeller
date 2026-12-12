//! CI connection of a project (ADR 0079). A local server stands in for GitHub; the egress policy allows it.

mod common;

use std::io::{Cursor, Write};
use std::sync::{Arc, Mutex};

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::response::IntoResponse;
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tm_api::egress::EgressPolicy;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, AppState};
use tower::ServiceExt;

/// What the fake saw: path and whether the request carried an authorization header.
type Seen = Arc<Mutex<Vec<(String, bool)>>>;

fn junit_zip(case: &str) -> Vec<u8> {
    let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
    w.start_file(
        "results/junit.xml",
        zip::write::SimpleFileOptions::default(),
    )
    .unwrap();
    write!(
        w,
        r#"<testsuite name="s" timestamp="2026-12-01T10:00:00"><testcase name="{case}" classname="c" time="0.1"/></testsuite>"#
    )
    .unwrap();
    w.finish().unwrap().into_inner()
}

/// A fake GitHub: the list answers with a link, the link redirects to another host name, which serves the zip.
async fn fake(case: &str) -> (String, Seen) {
    let seen: Seen = Arc::default();
    let s = seen.clone();
    let zip = junit_zip(case);
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let base = format!("http://127.0.0.1:{port}");
    let own = base.clone();
    let app = Router::new().fallback(move |req: Request<Body>| {
        let (s, zip, own) = (s.clone(), zip.clone(), own.clone());
        async move {
            let path = req.uri().path().to_owned();
            let auth = req.headers().contains_key("authorization");
            s.lock().unwrap().push((path.clone(), auth));
            match path.as_str() {
                "/repos/acme/app/actions/artifacts" => (
                    StatusCode::OK,
                    json!({"artifacts": [{"id": 7, "expired": false,
                        "archive_download_url": format!("{own}/dl/7")}]})
                    .to_string(),
                )
                    .into_response(),
                // A second host name for the same server: the credentials must not follow.
                "/dl/7" => (
                    StatusCode::FOUND,
                    [(
                        "location",
                        format!(
                            "http://localhost:{}/blob/7",
                            own.rsplit(':').next().unwrap()
                        ),
                    )],
                )
                    .into_response(),
                "/blob/7" => (StatusCode::OK, zip).into_response(),
                _ => StatusCode::NOT_FOUND.into_response(),
            }
        }
    });
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    (base, seen)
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

#[tokio::test]
async fn the_latest_artefact_is_imported_once_and_the_token_stays_on_its_host() {
    let app = common::app().await;
    let r = app_with(&app);
    let t = common::tree(&app.store, "dev").await;
    let (base, seen) = fake("Login works").await;
    let (_, tc) = call(
        &r,
        "POST",
        &format!("/features/{}/test-cases", t.feature),
        Some(json!({ "name": "Login works", "steps": [{ "action": "a", "expected": "b" }] })),
    )
    .await;
    let tc_id = tc["id"].as_str().unwrap().to_owned();
    let path = format!("/projects/{}/ci", t.project);

    // Created with a token; the answer never has it.
    let body = json!({ "provider": "github-actions", "baseUrl": base, "repository": "acme/app",
        "artifactName": "junit", "format": "junit", "secret": "ghp_secret_token" });
    let (st, saved) = call(&r, "PUT", &path, Some(body)).await;
    assert_eq!(st, StatusCode::CREATED, "{saved}");
    assert_eq!(saved["hasSecret"], true);
    assert!(!saved.to_string().contains("ghp_secret_token"));
    let (_, got) = call(&r, "GET", &path, None).await;
    assert!(!got.to_string().contains("ghp_secret_token"));

    // First sync imports the run, with its source.
    let (st, res) = call(&r, "POST", &format!("{path}/sync"), None).await;
    assert_eq!(st, StatusCode::OK, "{res}");
    assert_eq!(
        (
            res["status"].as_str(),
            res["files"].as_i64(),
            res["recorded"].as_i64()
        ),
        (Some("imported"), Some(1), Some(1)),
        "{res}"
    );
    let (_, hist) = call(&r, "GET", &format!("/test-cases/{tc_id}/results"), None).await;
    let rows = hist.as_array().unwrap();
    assert_eq!(rows.len(), 1, "{hist}");
    assert!(
        rows[0]["source"]
            .as_str()
            .unwrap()
            .contains("github-actions acme/app"),
        "{hist}"
    );

    // The same artefact is not fetched again.
    let (_, again) = call(&r, "POST", &format!("{path}/sync"), None).await;
    assert_eq!(again["status"], "unchanged", "{again}");
    let (_, conn) = call(&r, "GET", &path, None).await;
    assert_eq!(
        (conn["lastStatus"].as_str(), conn["lastArtifact"].as_str()),
        (Some("unchanged"), Some("7"))
    );

    // The token went to the first host, never to the host the redirect named.
    let seen = seen.lock().unwrap().clone();
    assert!(seen.contains(&("/repos/acme/app/actions/artifacts".to_owned(), true)));
    assert!(seen.contains(&("/dl/7".to_owned(), true)));
    assert!(seen.contains(&("/blob/7".to_owned(), false)), "{seen:?}");
}

#[tokio::test]
async fn a_failure_is_visible_on_the_connection() {
    let app = common::app().await;
    let r = app_with(&app);
    let t = common::tree(&app.store, "dev").await;
    let (base, _) = fake("x").await;
    let path = format!("/projects/{}/ci", t.project);
    let body = json!({ "provider": "github-actions", "baseUrl": base, "repository": "acme/other",
        "artifactName": "junit", "format": "junit", "secret": "tok" });
    assert_eq!(
        call(&r, "PUT", &path, Some(body)).await.0,
        StatusCode::CREATED
    );
    let (st, err) = call(&r, "POST", &format!("{path}/sync"), None).await;
    assert_eq!(st, StatusCode::BAD_GATEWAY, "{err}");
    let (_, conn) = call(&r, "GET", &path, None).await;
    assert_eq!(conn["lastStatus"], "failed");
    assert!(
        conn["lastError"]
            .as_str()
            .unwrap()
            .contains("does not know"),
        "{conn}"
    );
    assert!(!conn.to_string().contains("tok\""));
}

#[tokio::test]
async fn input_is_validated_and_another_tenants_project_is_not_found() {
    let app = common::app().await;
    let r = app_with(&app);
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "other").await;
    let path = format!("/projects/{}/ci", mine.project);
    let ok = json!({ "provider": "github-actions", "repository": "acme/app",
        "artifactName": "junit", "format": "junit", "secret": "tok" });
    for (what, patch) in [
        ("provider", json!({ "provider": "jenkins" })),
        ("repository", json!({ "repository": "acme" })),
        ("repository", json!({ "repository": "../etc/passwd" })),
        ("artifactName", json!({ "artifactName": "" })),
        ("secret", json!({ "secret": null })),
        ("baseUrl", json!({ "baseUrl": "ftp://x.example.com" })),
    ] {
        let mut body = ok.clone();
        for (k, v) in patch.as_object().unwrap() {
            body[k] = v.clone();
        }
        let (st, v) = call(&r, "PUT", &path, Some(body)).await;
        assert!(
            st == StatusCode::UNPROCESSABLE_ENTITY || st == StatusCode::BAD_REQUEST,
            "{what}: {st} {v}"
        );
    }
    assert_eq!(call(&r, "GET", &path, None).await.0, StatusCode::NOT_FOUND);

    let other = format!("/projects/{}/ci", theirs.project);
    for (m, p) in [
        ("GET", other.clone()),
        ("PUT", other.clone()),
        ("DELETE", other.clone()),
        ("POST", format!("{other}/sync")),
    ] {
        let (st, _) = call(&r, m, &p, Some(ok.clone())).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{m} {p}");
    }
}
