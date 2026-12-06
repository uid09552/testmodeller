//! Release labels on baselines, the summary since the last release and the change log (ADR 0062).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn setup(app: &common::App) -> (String, String) {
    let t = common::tree(&app.store, "dev").await;
    let (_, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(json!({"name": "TM"})),
        )
        .await;
    let base = format!("/threat-models/{}", id(&tm));
    let (_, c) = app
        .send(
            "POST",
            &format!("{base}/components"),
            Some(json!({"name": "API", "type": "api", "assetIds": []})),
        )
        .await;
    (base, id(&c))
}

async fn threat(app: &common::App, base: &str, comp: &str, title: &str) -> Value {
    let (st, v) = app
        .send(
            "POST",
            &format!("{base}/threats"),
            Some(json!({"title": title, "category": "spoofing", "targets": [{"kind": "component", "id": comp}], "status": "open"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    v
}

#[tokio::test]
async fn the_summary_compares_with_the_last_release_baseline_only() {
    let app = common::app().await;
    let (base, comp) = setup(&app).await;
    let (_, s) = app
        .send("GET", &format!("{base}/release-summary"), None)
        .await;
    assert_eq!(s["release"], Value::Null);
    assert_eq!(s["comparison"], Value::Null);

    threat(&app, &base, &comp, "Before").await;
    // A baseline without a label is not a release.
    app.send(
        "POST",
        &format!("{base}/baselines"),
        Some(json!({"name": "draft"})),
    )
    .await;
    let (st, b) = app
        .send(
            "POST",
            &format!("{base}/baselines"),
            Some(json!({"name": "R1", "releaseLabel": " 2.3.0 "})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{b}");
    assert_eq!(b["releaseLabel"], "2.3.0");
    threat(&app, &base, &comp, "After").await;

    let (st, s) = app
        .send("GET", &format!("{base}/release-summary"), None)
        .await;
    assert_eq!(st, StatusCode::OK, "{s}");
    assert_eq!(s["release"]["releaseLabel"], "2.3.0", "{s}");
    let added = s["comparison"]["added"].as_array().unwrap();
    assert_eq!(added.len(), 1);
    assert_eq!(added[0]["title"], "After");

    // Too long a label is refused.
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/baselines"),
            Some(json!({"name": "R2", "releaseLabel": "x".repeat(81)})),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_change_log_lists_what_changed_since_the_release() {
    let app = common::app().await;
    let (base, comp) = setup(&app).await;
    threat(&app, &base, &comp, "Old").await;
    app.send(
        "POST",
        &format!("{base}/baselines"),
        Some(json!({"name": "R1", "releaseLabel": "1.0"})),
    )
    .await;
    threat(&app, &base, &comp, "New").await;

    let (st, l) = app.send("GET", &format!("{base}/changes"), None).await;
    assert_eq!(st, StatusCode::OK, "{l}");
    let items = l["items"].as_array().unwrap();
    assert!(items
        .iter()
        .any(|i| i["kind"] == "threat" && i["name"] == "New" && i["change"] == "added"));
    assert!(!items.iter().any(|i| i["name"] == "Old"));
    assert!(l["since"].is_string());

    // Without a release or `since` everything is listed; a bad time is refused.
    let (_, all) = app
        .send(
            "GET",
            &format!("{base}/changes?since=2000-01-01T00:00:00Z"),
            None,
        )
        .await;
    assert!(all["items"]
        .as_array()
        .unwrap()
        .iter()
        .any(|i| i["name"] == "Old"));
    let (st, _) = app
        .send("GET", &format!("{base}/changes?since=yesterday"), None)
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn another_tenants_model_is_not_found() {
    let app = common::app().await;
    let project = app
        .store
        .create_project(
            "other",
            tm_storage::NamedFields {
                name: "P".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    let tm = app
        .store
        .create_threat_model(project, Default::default(), Default::default())
        .await
        .unwrap()
        .audit
        .id;
    for p in ["release-summary", "changes"] {
        let (st, _) = app
            .send("GET", &format!("/threat-models/{tm}/{p}"), None)
            .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{p}");
    }
}
