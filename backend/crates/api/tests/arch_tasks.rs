//! Architecture tasks and the component type palette (ADR 0055).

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

fn status(v: &Value, rule: &str, comp: &str) -> String {
    v["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["ruleId"] == rule && t["componentId"] == comp)
        .unwrap_or_else(|| panic!("{rule} not found in {v}"))["status"]
        .as_str()
        .unwrap()
        .to_owned()
}

#[tokio::test]
async fn tasks_follow_the_architecture_and_close_when_it_is_fixed() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let internal = id(&make(
        &app,
        &format!("{base}/zones"),
        json!({"name": "Internal", "kind": "internal", "trustLevel": 3}),
    )
    .await);
    let db = id(&make(
        &app,
        &format!("{base}/components"),
        json!({"name": "DB", "type": "relational-database", "internetFacing": true}),
    )
    .await);

    let (st, t) = app.send("GET", &format!("{base}/tasks"), None).await;
    assert_eq!(st, StatusCode::OK, "{t}");
    assert_eq!(t["rulesetVersion"], 1);
    assert_eq!(status(&t, "DATA-ZONE", &db), "open");
    assert_eq!(status(&t, "DATA-NOT-PUBLIC", &db), "open");
    assert_eq!(status(&t, "DB-BACKUP", &db), "open");

    // Fix the architecture: the tasks close without anyone ticking them.
    let (st, v) = app
        .send("GET", &format!("{base}/components/{db}"), None)
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (st, v) = app
        .send_if_match(
            "PUT",
            &format!("{base}/components/{db}"),
            v["version"].as_i64().unwrap(),
            json!({"name": "DB", "type": "relational-database", "internetFacing": false, "zoneId": internal}),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let backup = id(&make(
        &app,
        &format!("{base}/components"),
        json!({"name": "Backup", "type": "backup"}),
    )
    .await);
    make(
        &app,
        &format!("{base}/flows"),
        json!({"sourceId": db, "targetId": backup, "relationship": "replicates-backs-up"}),
    )
    .await;
    let (_, t) = app.send("GET", &format!("{base}/tasks"), None).await;
    assert_eq!(status(&t, "DATA-ZONE", &db), "done");
    assert_eq!(status(&t, "DATA-NOT-PUBLIC", &db), "done");
    assert_eq!(status(&t, "DB-BACKUP", &db), "done");
    assert_eq!(status(&t, "DATA-FLOWS-ENCRYPTION", &db), "open");

    // Dismiss with a reason, then take it back.
    let path = format!("{base}/tasks/DATA-FLOWS-ENCRYPTION/{db}");
    assert_eq!(
        app.send("PUT", &path, Some(json!({"reason": " "}))).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(
        app.send("PUT", &path, Some(json!({"reason": "Same host"})))
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (_, t) = app.send("GET", &format!("{base}/tasks"), None).await;
    assert_eq!(status(&t, "DATA-FLOWS-ENCRYPTION", &db), "dismissed");
    let task = t["tasks"]
        .as_array()
        .unwrap()
        .iter()
        .find(|x| x["status"] == "dismissed")
        .unwrap();
    assert_eq!(task["reason"], "Same host");
    assert_eq!(t["dismissed"], 1);
    assert_eq!(
        app.send("DELETE", &path, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(
        app.send("DELETE", &path, None).await.0,
        StatusCode::NOT_FOUND
    );
    let (st, _) = app
        .send(
            "PUT",
            &format!("{base}/tasks/NOPE/{db}"),
            Some(json!({"reason": "x"})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

/// AGENTS.md rule 10: a component of another threat model cannot be dismissed against this one.
#[tokio::test]
async fn a_component_of_another_threat_model_is_not_found() {
    let app = common::app().await;
    let base = threat_model(&app).await;
    let other = threat_model(&app).await;
    let theirs = id(&make(
        &app,
        &format!("{other}/components"),
        json!({"name": "X", "type": "service"}),
    )
    .await);
    let (st, _) = app
        .send(
            "PUT",
            &format!("{base}/tasks/SECRETS/{theirs}"),
            Some(json!({"reason": "x"})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (_, t) = app.send("GET", &format!("{base}/tasks"), None).await;
    assert!(t["tasks"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn the_palette_is_searched_by_type_layer_or_product() {
    let app = common::app().await;
    let (_, all) = app.send("GET", "/component-types", None).await;
    assert_eq!(all.as_array().unwrap().len(), 32);
    let (_, s3) = app.send("GET", "/component-types?q=s3", None).await;
    assert_eq!(s3[0]["type"], "object-storage");
    assert_eq!(s3.as_array().unwrap().len(), 1);
    let (_, data) = app.send("GET", "/component-types?q=data", None).await;
    assert!(data
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["layer"] == "data"));
}
