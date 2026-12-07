//! Drift: a source compared with the model; nothing is changed (ADR 0057).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn threat_model(app: &common::App) -> String {
    let t = common::tree(&app.store, "dev").await;
    let (_, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(json!({"name": "TM"})),
        )
        .await;
    format!("/threat-models/{}", id(&tm))
}

#[tokio::test]
async fn a_comparison_lists_added_removed_and_changed_and_changes_nothing() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let accept = |body: Value| {
        let (app, base) = (&app, base.clone());
        async move {
            app.send("POST", &format!("{base}/imports/accept"), Some(body))
                .await
        }
    };
    let (st, _) = accept(json!({"components": [
        {"name": "Web", "type": "web-frontend"}, {"name": "Old", "type": "service"}, {"name": "DB", "type": "relational-database"}],
        "flows": [{"source": "Web", "target": "DB"}]})).await;
    assert_eq!(st, StatusCode::OK);

    let csv = "kind,name,type,source,target\ncomponent,Web,api,,\ncomponent,DB,relational-database,,\ncomponent,Queue,message-broker,,\nflow,,calls,Web,Queue\n";
    let (st, r) = app
        .send(
            "POST",
            &format!("{base}/drift"),
            Some(json!({"format": "csv", "content": csv})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");
    let has = |c: &str, k: &str, n: &str| {
        r["findings"]
            .as_array()
            .unwrap()
            .iter()
            .any(|f| f["change"] == c && f["kind"] == k && f["name"] == n)
    };
    assert!(has("added", "component", "Queue"));
    assert!(has("removed", "component", "Old"));
    assert!(has("changed", "component", "Web"));
    assert!(has("added", "flow", "Web → Queue"));
    assert!(has("removed", "flow", "Web → DB"));
    assert_eq!(
        (
            r["added"].as_u64(),
            r["removed"].as_u64(),
            r["changed"].as_u64()
        ),
        (Some(2), Some(2), Some(1))
    );

    let (_, comps) = app.send("GET", &format!("{base}/components"), None).await;
    assert_eq!(comps.as_array().unwrap().len(), 3, "nothing changed");
    let (st, last) = app.send("GET", &format!("{base}/drift"), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(last["findings"], r["findings"]);
}

#[tokio::test]
async fn no_comparison_is_not_found_and_a_bad_source_is_refused() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    assert_eq!(
        app.send("GET", &format!("{base}/drift"), None).await.0,
        StatusCode::NOT_FOUND
    );
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/drift"),
            Some(json!({"format": "csv", "content": "x"})),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
}

/// AGENTS.md rule 10.
#[tokio::test]
async fn another_tenants_findings_are_not_found() {
    let app = common::app().await;
    let t = common::tree(&app.store, "other").await;
    let other = app
        .store
        .create_threat_model(t.project, Default::default(), Default::default())
        .await
        .unwrap()
        .audit
        .id;
    let (st, _) = app
        .send("GET", &format!("/threat-models/{other}/drift"), None)
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = app
        .send(
            "POST",
            &format!("/threat-models/{other}/drift"),
            Some(json!({"format": "csv", "content": "kind,name,type\ncomponent,A,api"})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_changed_protocol_or_service_is_a_changed_finding() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/imports/accept"),
            Some(json!({"components": [
                {"name": "Web", "type": "web-frontend"},
                {"name": "API", "type": "api", "services": [{"name": "HTTPS", "protocol": "https", "port": 443}]}],
                "flows": [{"source": "Web", "target": "API", "protocol": "https", "port": 443, "encrypted": "yes"}]})),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    let csv = "kind,name,type,source,target,protocol,port,encrypted\ncomponent,Web,web-frontend,,,,,\ncomponent,API,api,,,,,\nflow,,calls,Web,API,http,80,no\n";
    let (st, r) = app
        .send(
            "POST",
            &format!("{base}/drift"),
            Some(json!({"format": "csv", "content": csv})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");
    let f = r["findings"]
        .as_array()
        .unwrap()
        .iter()
        .find(|f| f["kind"] == "flow" && f["change"] == "changed")
        .expect("a changed flow");
    assert_eq!(f["name"], "Web → API");
    assert_eq!(
        f["detail"],
        "protocol HTTPS → HTTP; port 443 → 80; encrypted yes → no"
    );
    let (_, flows) = app.send("GET", &format!("{base}/flows"), None).await;
    assert_eq!(flows[0]["protocol"], "https", "drift never edits the model");
}
