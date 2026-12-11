//! Undo of a test case delete (ADR 0074). Requires Postgres.

mod common;

use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn a_deleted_test_case_comes_back_with_id_number_assignments_and_results() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (status, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({
                "name": "Valid login", "tags": ["smoke"], "steps": [{ "action": "a", "expected": "b" }],
                "assignments": [{ "modelId": t.model, "transitionId": t.graph.transitions[0].id }],
            })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{tc}");
    let id = tc["id"].as_str().unwrap().to_owned();
    let (_, before) = app.send("GET", &format!("/test-cases/{id}"), None).await;

    {
        let (s, _) = app
            .send_raw(
                "POST",
                &format!("/projects/{}/test-results?format=junit", t.project),
                Some((
                    "application/xml",
                    br#"<testsuites><testsuite name="s" timestamp="2026-10-01T09:00:00"><testcase name="Valid login"/></testsuite></testsuites>"#.to_vec(),
                )),
            )
            .await;
        assert_eq!(s, StatusCode::OK);
    }

    let (status, _) = app.send("DELETE", &format!("/test-cases/{id}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = app.send("GET", &format!("/test-cases/{id}"), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    let (status, back) = app
        .send("POST", &format!("/trash/{id}/restore"), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{back}");
    assert_eq!(back["id"], json!(id));
    assert_eq!(back["name"], before["name"]);
    assert_eq!(back["tags"], json!(["smoke"]));
    assert_eq!(back["assignments"], before["assignments"]);
    assert_eq!(back["lastResult"]["status"], json!("passed"));
    let (_, again) = app.send("GET", &format!("/test-cases/{id}"), None).await;
    assert_eq!(again["id"], json!(id));

    // The copy is used up.
    let (status, _) = app
        .send("POST", &format!("/trash/{id}/restore"), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn restoring_something_never_deleted_or_another_tenants_copy_is_not_found() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (_, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({ "name": "Alive", "steps": [] })),
        )
        .await;
    let alive = tc["id"].as_str().unwrap();
    let (status, _) = app
        .send("POST", &format!("/trash/{alive}/restore"), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Another tenant deleted one: its copy is not ours to restore.
    let other = common::tree(&app.store, "someone-else").await;
    let foreign = app
        .store
        .create_test_case(
            other.feature,
            &tm_domain::TestCaseData {
                name: "Theirs".into(),
                description: None,
                preconditions: None,
                priority: None,
                status: tm_domain::TestCaseStatus::Draft,
                tags: vec![],
                steps: vec![],
                implementation_url: None,
                backlog_url: None,
                data_table: None,
            },
            tm_domain::Origin::Manual,
            &[],
            &[],
        )
        .await
        .unwrap()
        .audit
        .id;
    app.store.delete_test_case(foreign).await.unwrap();
    let (status, _) = app
        .send("POST", &format!("/trash/{foreign}/restore"), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    // Nothing came back for the other tenant either.
    assert!(app.store.get_test_case(foreign).await.is_err());
}

#[tokio::test]
async fn a_test_case_whose_feature_is_gone_cannot_be_restored() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (_, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({ "name": "Orphan", "steps": [] })),
        )
        .await;
    let id = tc["id"].as_str().unwrap();
    app.send("DELETE", &format!("/test-cases/{id}"), None).await;
    app.send("DELETE", &format!("/models/{}", t.model), None)
        .await;
    let (status, _) = app
        .send("DELETE", &format!("/features/{}", t.feature), None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = app
        .send("POST", &format!("/trash/{id}/restore"), None)
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
}
