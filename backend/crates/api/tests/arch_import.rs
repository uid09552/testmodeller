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

#[tokio::test]
async fn accepting_stores_flow_protocol_details_and_component_services() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let (st, r) = app
        .send(
            "POST",
            &format!("{base}/imports/accept"),
            Some(json!({
                "components": [
                    {"name": "Web", "type": "web-frontend"},
                    {"name": "API", "type": "api", "services": [
                        {"name": "HTTPS 8443", "protocol": "https", "port": 8443, "exposure": "internet"},
                        {"name": "SSH 22", "protocol": "ssh", "port": 22}
                    ]}
                ],
                "flows": [{
                    "source": "Web", "target": "API", "protocol": "https", "port": 8443,
                    "protocolVersion": "TLS 1.3", "encrypted": "yes", "authentication": "oauth2"
                }]
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");
    let (_, flows) = app.send("GET", &format!("{base}/flows"), None).await;
    let f = &flows[0];
    assert_eq!(f["protocol"], "https");
    assert_eq!(f["port"], 8443);
    assert_eq!(f["protocolVersion"], "TLS 1.3");
    assert_eq!(f["encrypted"], "yes");
    assert_eq!(f["authentication"], "oauth2");
    let (_, services) = app.send("GET", &format!("{base}/services"), None).await;
    let services = services.as_array().unwrap();
    assert_eq!(services.len(), 2);
    let ssh = services.iter().find(|s| s["port"] == 22).unwrap();
    assert_eq!(
        ssh["purpose"], "admin",
        "an administrative protocol marks an admin service"
    );
    let https = services.iter().find(|s| s["port"] == 8443).unwrap();
    assert_eq!(https["exposure"], "internet");
}

#[tokio::test]
async fn terraform_rules_are_previewed_as_services_with_a_guess_warning() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let tf = "resource \"aws_security_group\" \"web_sg\" {\n  ingress {\n    from_port = 443\n    to_port = 443\n    cidr_blocks = [\"0.0.0.0/0\"]\n  }\n}\nresource \"aws_instance\" \"web\" {\n  vpc_security_group_ids = [aws_security_group.web_sg.id]\n}\n";
    let (st, p) = app
        .send(
            "POST",
            &format!("{base}/imports/preview"),
            Some(json!({"format": "terraform", "content": tf})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{p}");
    let web = &p["proposal"]["components"][0];
    assert_eq!(web["services"][0]["protocol"], "https");
    assert_eq!(web["services"][0]["exposure"], "internet");
    assert!(p["warnings"].to_string().contains("guess"));
    let (_, services) = app.send("GET", &format!("{base}/services"), None).await;
    assert!(
        services.as_array().unwrap().is_empty(),
        "a preview saves nothing"
    );
}
