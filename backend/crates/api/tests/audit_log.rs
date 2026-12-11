//! The audit log of all areas (ADR 0077). Requires Postgres.

mod common;

use axum::http::StatusCode;
use serde_json::json;
use tm_storage::NewAuditRow;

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
