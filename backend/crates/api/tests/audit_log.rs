//! The audit log of all areas (ADR 0077). Requires Postgres.

mod common;

use axum::body::Body;
use axum::http::Request;
use axum::http::StatusCode;
use chrono::{Duration, Utc};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tm_api::api_keys;
use tm_storage::{NewApiKey, NewAuditRow};
use tower::ServiceExt;

#[tokio::test]
async fn changes_are_recorded_without_content_and_reads_are_not() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;

    let (st, _) = app
        .send_if_match(
            "PATCH",
            &format!("/projects/{}", t.project),
            1,
            json!({ "name": "Secret plan name" }),
        )
        .await;
    assert!(st.is_success(), "{st}");
    app.send("GET", &format!("/projects/{}", t.project), None)
        .await;
    // A failed change is not an entry.
    let (st, _) = app
        .send("DELETE", &format!("/features/{}", uuid::Uuid::nil()), None)
        .await;
    assert!(!st.is_success());

    let (st, list) = app.send("GET", "/audit?area=projects", None).await;
    assert_eq!(st, StatusCode::OK, "{list}");
    let rows = list.as_array().unwrap();
    assert_eq!(rows.len(), 1, "{list}");
    assert_eq!(rows[0]["action"], "update");
    assert_eq!(rows[0]["entity"], "projects");
    assert_eq!(rows[0]["entityId"], t.project.to_string());
    assert!(!list.to_string().contains("Secret plan name"));

    let (st, csv) = app.get_text("/audit/export?area=projects").await;
    assert_eq!(st, StatusCode::OK);
    assert!(csv.starts_with("at,actor,area,action,entity,entityId\n"));
    assert_eq!(csv.lines().count(), 2, "{csv}");

    let (st, _) = app.send("GET", "/audit?limit=0", None).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn the_log_of_another_tenant_is_not_visible() {
    let app = common::app().await;
    app.store
        .record_audit(&NewAuditRow {
            tenant: "other-tenant",
            actor: Some("eve"),
            area: "projects",
            action: "delete",
            entity: "projects",
            entity_id: None,
        })
        .await
        .unwrap();
    let (st, list) = app.send("GET", "/audit?actor=eve", None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(list.as_array().unwrap().is_empty(), "{list}");
}

#[tokio::test]
async fn a_change_through_mcp_is_recorded_under_the_key_owner() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let key = api_keys::generate();
    app.store
        .create_api_key(NewApiKey {
            tenant: "dev",
            subject: "robot-user",
            name: "test",
            prefix: &api_keys::display_prefix(&key),
            hash: &api_keys::hash(&key),
            role: "Editor",
            project_id: None,
            expires_at: Some(Utc::now() + Duration::days(1)),
        })
        .await
        .unwrap();
    let call = json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {
        "name": "tm_patch_model", "arguments": { "modelId": t.model, "name": "Via MCP" } } });
    let res = app
        .router
        .clone()
        .oneshot(
            Request::builder()
                .method("POST")
                .uri("/api/v1/mcp")
                .header("content-type", "application/json")
                .header("authorization", format!("Bearer {key}"))
                .body(Body::from(call.to_string()))
                .unwrap(),
        )
        .await
        .unwrap();
    let body: Value =
        serde_json::from_slice(&res.into_body().collect().await.unwrap().to_bytes()).unwrap();
    assert_eq!(body["result"]["isError"], false, "{body}");

    let (_, list) = app.send("GET", "/audit?actor=robot-user", None).await;
    let rows = list.as_array().unwrap();
    assert!(
        rows.iter()
            .any(|r| r["area"] == "models" && r["action"] == "update"),
        "{list}"
    );
    assert!(!list.to_string().contains("Via MCP"));
}
