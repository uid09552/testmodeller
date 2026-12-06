//! Use cases of a threat model, the misuse view and drafts from features (ADR 0053).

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

async fn threat_model(app: &common::App) -> (String, common::Tree) {
    let t = common::tree(&app.store, "dev").await;
    let tm = make(
        app,
        &format!("/projects/{}/threat-model", t.project),
        json!({"name": "TM"}),
    )
    .await;
    (format!("/threat-models/{}", id(&tm)), t)
}

#[tokio::test]
async fn a_use_case_shows_the_threats_on_its_steps() {
    let app = common::app().await;
    let (base, _) = threat_model(&app).await;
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
        json!({"sourceId": web, "targetId": api, "relationship": "calls"}),
    )
    .await);

    let uc = make(
        &app,
        &format!("{base}/use-cases"),
        json!({"name": "Sign in", "actor": "Customer", "steps": [
            {"text": "Open the page", "componentId": web},
            {"text": "Send credentials", "flowId": flow},
            {"text": "See the home page"}]}),
    )
    .await;
    assert_eq!(uc["steps"].as_array().unwrap().len(), 3);
    let path = format!("{base}/use-cases/{}", id(&uc));

    let (_, m) = app.send("GET", &format!("{path}/misuse"), None).await;
    assert_eq!(m["unreviewed"], json!([0, 1]));
    assert_eq!(m["flowIds"], json!([flow]));

    let threat = make(
        &app,
        &format!("{base}/threats"),
        json!({"title": "Sniffed credentials", "category": "information-disclosure",
            "targets": [{"kind": "flow", "id": flow}]}),
    )
    .await;
    let (_, m) = app.send("GET", &format!("{path}/misuse"), None).await;
    assert_eq!(m["steps"][1]["threatIds"], json!([id(&threat)]));
    assert_eq!(m["unreviewed"], json!([0]));
    assert_eq!(m["threatIds"], json!([id(&threat)]));

    // Replace and delete.
    let (st, v) = app
        .send(
            "PUT",
            &path,
            Some(json!({"name": "Log in", "steps": [{"text": "Only step"}]})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["name"], "Log in");
    assert_eq!(
        app.send("DELETE", &path, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(app.send("GET", &path, None).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn invalid_use_cases_are_refused() {
    let app = common::app().await;
    let (base, _) = threat_model(&app).await;
    for body in [json!({"name": "x", "steps": []}), json!({"name": "x"})] {
        let (st, _) = app
            .send("POST", &format!("{base}/use-cases"), Some(body))
            .await;
        assert!(st.is_client_error(), "{st}");
    }
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/use-cases"),
            Some(json!({"name": " ", "steps": [{"text": "a"}]})),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

/// AGENTS.md rule 10: a component, flow or asset of another threat model is not found, and so is a use case.
#[tokio::test]
async fn elements_of_another_threat_model_are_not_found() {
    let app = common::app().await;
    let (base, _) = threat_model(&app).await;
    let (other, _) = threat_model(&app).await;
    let foreign = id(&make(
        &app,
        &format!("{other}/components"),
        json!({"name": "X", "type": "api"}),
    )
    .await);
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/use-cases"),
            Some(json!({"name": "u", "steps": [{"text": "a", "componentId": foreign}]})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/use-cases"),
            Some(
                json!({"name": "u", "steps": [{"text": "a"}], "assetIds": [uuid::Uuid::new_v4()]}),
            ),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    let theirs = make(
        &app,
        &format!("{other}/use-cases"),
        json!({"name": "t", "steps": [{"text": "a"}]}),
    )
    .await;
    let path = format!("{base}/use-cases/{}", id(&theirs));
    assert_eq!(app.send("GET", &path, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        app.send("DELETE", &path, None).await.0,
        StatusCode::NOT_FOUND
    );
    let (_, list) = app.send("GET", &format!("{base}/use-cases"), None).await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn deriving_returns_drafts_and_saves_nothing() {
    let app = common::app().await;
    let (base, t) = threat_model(&app).await;
    app.store
        .create_feature(
            t.component,
            tm_storage::FeatureFields {
                name: "Pay".into(),
                description: None,
                scenario_description: Some("Given a user\nWhen they pay\nThen it is booked".into()),
                tags: None,
            },
        )
        .await
        .unwrap();
    let (st, drafts) = app
        .send("POST", &format!("{base}/use-cases/derive"), None)
        .await;
    assert_eq!(st, StatusCode::OK, "{drafts}");
    let (_, list) = app.send("GET", &format!("{base}/use-cases"), None).await;
    assert!(list.as_array().unwrap().is_empty(), "drafts are not saved");
    assert_eq!(drafts.as_array().unwrap().len(), 1, "{drafts}");
    assert_eq!(drafts[0]["name"], "Pay");
    assert_eq!(drafts[0]["steps"].as_array().unwrap().len(), 3);
}
