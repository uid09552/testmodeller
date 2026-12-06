//! Importing an architecture: preview first, nothing saved until accepted (ADR 0056).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn threat_model(app: &common::App) -> String {
    let t = common::tree(&app.store, "dev").await;
    let (st, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(json!({"name": "TM"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{tm}");
    format!("/threat-models/{}", id(&tm))
}

const CSV: &str = "kind,name,type,zone,source,target,internetFacing,trust\n\
zone,Internal,internal,,,,,3\n\
component,Web,web-frontend,Internal,,,yes,\n\
component,API,api,Internal,,,,\n\
flow,,calls,,Web,API,,\n";

#[tokio::test]
async fn a_preview_saves_nothing_and_accepting_creates_the_proposal() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let (st, p) = app
        .send(
            "POST",
            &format!("{base}/imports/preview"),
            Some(json!({"format": "csv", "content": CSV})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{p}");
    assert_eq!(p["proposal"]["components"].as_array().unwrap().len(), 2);
    let (_, comps) = app.send("GET", &format!("{base}/components"), None).await;
    assert!(
        comps.as_array().unwrap().is_empty(),
        "a preview does not save"
    );

    let (st, r) = app
        .send(
            "POST",
            &format!("{base}/imports/accept"),
            Some(p["proposal"].clone()),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");
    assert_eq!(
        (
            r["zones"].as_u64(),
            r["components"].as_u64(),
            r["flows"].as_u64()
        ),
        (Some(1), Some(2), Some(1))
    );
    let (_, comps) = app.send("GET", &format!("{base}/components"), None).await;
    let web = comps
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["name"] == "Web")
        .unwrap();
    assert_eq!(web["internetFacing"], true);
    assert!(web["zoneId"].is_string());
    let (_, flows) = app.send("GET", &format!("{base}/flows"), None).await;
    assert_eq!(flows.as_array().unwrap().len(), 1);

    // A second preview leaves out what exists; accepting the same names again is a conflict.
    let (_, p2) = app
        .send(
            "POST",
            &format!("{base}/imports/preview"),
            Some(json!({"format": "csv", "content": CSV})),
        )
        .await;
    assert!(p2["proposal"]["components"].as_array().unwrap().is_empty());
    assert!(p2["warnings"].to_string().contains("already exist"));
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/imports/accept"),
            Some(p["proposal"].clone()),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT);
    let (_, comps) = app.send("GET", &format!("{base}/components"), None).await;
    assert_eq!(
        comps.as_array().unwrap().len(),
        2,
        "the failed accept left nothing behind"
    );
}

#[tokio::test]
async fn bad_sources_are_refused() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let bad = [
        json!({"format": "csv", "content": "kind,name,type\ncomponent,X,mainframe"}),
        json!({"format": "json", "content": "{\"nope\": 1}"}),
        json!({"format": "tm7", "content": "<!DOCTYPE a [<!ENTITY x \"y\">]><a/>"}),
        json!({"format": "tm7", "content": "<a/>"}),
    ];
    for b in bad {
        let (st, v) = app
            .send("POST", &format!("{base}/imports/preview"), Some(b.clone()))
            .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{b}: {v}");
    }
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/imports/preview"),
            Some(json!({"format": "pdf", "content": ""})),
        )
        .await;
    assert!(st.is_client_error());
    // A flow that names an unknown component is dropped by the server, not trusted from the client.
    let (st, r) = app
        .send(
            "POST",
            &format!("{base}/imports/accept"),
            Some(json!({
            "components": [{"name": "A", "type": "api"}],
            "flows": [{"source": "A", "target": "Ghost"}]})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");
    assert_eq!(r["flows"], 0);
}

/// AGENTS.md rule 10: the path decides the tenant, so another tenant's threat model is not found.
#[tokio::test]
async fn another_tenants_threat_model_is_not_found() {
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
        .send(
            "POST",
            &format!("/threat-models/{other}/imports/preview"),
            Some(json!({"format": "csv", "content": CSV})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn terraform_is_previewed_as_a_proposal_and_saves_nothing() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let tf = "resource \"aws_db_instance\" \"db\" {\n  engine = \"postgres\"\n}\nresource \"aws_instance\" \"app\" {\n  db = aws_db_instance.db.address\n}\n";
    let (st, p) = app
        .send(
            "POST",
            &format!("{base}/imports/preview"),
            Some(json!({"format": "terraform", "content": tf})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{p}");
    assert_eq!(p["proposal"]["components"].as_array().unwrap().len(), 2);
    assert_eq!(p["proposal"]["flows"].as_array().unwrap().len(), 1);
    let (_, comps) = app.send("GET", &format!("{base}/components"), None).await;
    assert!(comps.as_array().unwrap().is_empty());
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/imports/preview"),
            Some(json!({"format": "bicep", "content": "param a string\n"})),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
}
