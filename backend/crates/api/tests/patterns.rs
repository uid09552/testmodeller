//! Control patterns: suggestions for open threats and accepting them one by one (ADR 0054).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn make(app: &common::App, path: &str, body: Value) -> Value {
    let (st, v) = app.send("POST", path, Some(body)).await;
    assert!(st.is_success(), "{path}: {st} {v}");
    v
}

async fn threat_model(app: &common::App) -> String {
    let t = common::tree(&app.store, "dev").await;
    let tm = make(
        app,
        &format!("/projects/{}/threat-model", t.project),
        json!({"name": "TM"}),
    )
    .await;
    format!("/threat-models/{}", id(&tm))
}

#[tokio::test]
async fn the_catalogue_of_patterns_is_listed() {
    let app = common::app().await;
    let (st, v) = app.send("GET", "/control-patterns", None).await;
    assert_eq!(st, StatusCode::OK);
    let gw = v
        .as_array()
        .unwrap()
        .iter()
        .find(|p| p["key"] == "api-gateway")
        .unwrap();
    assert!(gw["categories"]
        .as_array()
        .unwrap()
        .contains(&json!("denial-of-service")));
}

#[tokio::test]
async fn open_threats_are_suggested_and_linked_one_by_one_without_changing_ratings() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let api = id(&make(
        &app,
        &format!("{base}/components"),
        json!({"name": "API", "type": "api"}),
    )
    .await);
    let mk = |title: &'static str, cat: &'static str| {
        let (base, api) = (base.clone(), api.clone());
        let app = &app;
        async move {
            make(
                app,
                &format!("{base}/threats"),
                json!({
                "title": title, "category": cat, "status": "open",
                "targets": [{"kind": "component", "id": api}],
                "inherent": {"likelihood": 4, "impact": 4}}),
            )
            .await
        }
    };
    let dos = mk("Flood", "denial-of-service").await;
    let spoof = mk("Forged caller", "spoofing").await;
    let _info = mk("Leak", "information-disclosure").await;

    let path = format!("{base}/components/{api}/pattern-suggestions");
    let (st, s) = app.send("GET", &path, None).await;
    assert_eq!(st, StatusCode::OK, "{s}");
    let gw = s
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["patternKey"] == "api-gateway")
        .unwrap();
    assert_eq!(gw["threatIds"].as_array().unwrap().len(), 2);
    assert!(gw.get("controlId").is_none());

    // Linking one threat creates the control (planned); the second reuses it.
    let accept = format!("{path}/accept");
    let (st, a) = app
        .send(
            "POST",
            &accept,
            Some(json!({"patternKey": "api-gateway", "threatId": id(&dos)})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{a}");
    assert_eq!(a["created"], true);
    let control = a["controlId"].as_str().unwrap().to_owned();
    let (_, a2) = app
        .send(
            "POST",
            &accept,
            Some(json!({"patternKey": "api-gateway", "threatId": id(&spoof)})),
        )
        .await;
    assert_eq!(
        (a2["created"].as_bool(), a2["controlId"].as_str()),
        (Some(false), Some(control.as_str()))
    );

    let (_, s) = app.send("GET", &path, None).await;
    let gw = s
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["patternKey"] == "api-gateway");
    assert!(gw.is_none(), "every matching threat is linked: {s}");

    let (_, c) = app
        .send("GET", &format!("{base}/controls/{control}"), None)
        .await;
    assert_eq!(c["status"], "planned");
    assert_eq!(c["threatIds"].as_array().unwrap().len(), 2);
    let (_, t) = app
        .send("GET", &format!("{base}/threats/{}", id(&dos)), None)
        .await;
    assert_eq!(t["status"], "open", "status stays");
    assert_eq!(t["inherentScore"], 16, "rating stays");
    assert!(t["controlIds"]
        .as_array()
        .unwrap()
        .contains(&json!(control)));

    let (_, marks) = app
        .send("GET", &format!("{base}/pattern-controls"), None)
        .await;
    assert_eq!(marks[0]["patternKey"], "api-gateway");
    assert_eq!(marks[0]["componentIds"], json!([api]));
}

/// AGENTS.md rule 10: a threat or component of another threat model is not found.
#[tokio::test]
async fn threats_and_components_of_another_threat_model_are_not_found() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let other = threat_model(&app).await;
    let mine = id(&make(
        &app,
        &format!("{base}/components"),
        json!({"name": "API", "type": "api"}),
    )
    .await);
    let theirs = id(&make(
        &app,
        &format!("{other}/components"),
        json!({"name": "API", "type": "api"}),
    )
    .await);
    let foreign = make(
        &app,
        &format!("{other}/threats"),
        json!({
        "title": "T", "category": "spoofing", "status": "open",
        "targets": [{"kind": "component", "id": theirs}]}),
    )
    .await;

    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/components/{mine}/pattern-suggestions/accept"),
            Some(json!({"patternKey": "api-gateway", "threatId": id(&foreign)})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = app
        .send(
            "GET",
            &format!("{base}/components/{theirs}/pattern-suggestions"),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = app
        .send(
            "POST",
            &format!("{other}/components/{theirs}/pattern-suggestions/accept"),
            Some(json!({"patternKey": "nope", "threatId": id(&foreign)})),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
}

/// A protocol pattern covers a threat on a flow that uses the protocol (#117).
#[tokio::test]
async fn a_protocol_pattern_covers_a_threat_on_a_flow_of_the_component() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let web = id(&make(
        &app,
        &format!("{base}/components"),
        json!({"name": "Web", "type": "web-frontend"}),
    )
    .await);
    let api = id(&make(
        &app,
        &format!("{base}/components"),
        json!({"name": "API", "type": "api"}),
    )
    .await);
    let flow = id(&make(
        &app,
        &format!("{base}/flows"),
        json!({"sourceId": web, "targetId": api, "relationship": "calls", "protocol": "https", "encrypted": "yes"}),
    )
    .await);
    let threat = id(&make(
        &app,
        &format!("{base}/threats"),
        json!({"title": "Sniffing", "category": "information-disclosure", "status": "open",
               "targets": [{"kind": "flow", "id": flow}]}),
    )
    .await);
    let path = format!("{base}/components/{api}/pattern-suggestions");
    let (st, s) = app.send("GET", &path, None).await;
    assert_eq!(st, StatusCode::OK, "{s}");
    let hit = s
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["threatIds"].as_array().unwrap().contains(&json!(threat)))
        .unwrap_or_else(|| panic!("no protocol suggestion: {s}"));
    let key = hit["patternKey"].as_str().unwrap().to_owned();
    let (st, a) = app
        .send(
            "POST",
            &format!("{path}/accept"),
            Some(json!({"patternKey": key, "threatId": threat})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{a}");
}
