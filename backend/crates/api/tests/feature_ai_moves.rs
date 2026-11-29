//! Moves of features and test cases, and the accept/reject flow of feature AI proposals
//! (rule 8: nothing is stored before an explicit accept). Requires Docker.

mod common;

use std::time::Duration;

use axum::http::StatusCode;
use serde_json::{json, Value};

#[tokio::test]
async fn a_feature_and_a_test_case_move_to_another_parent() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (_, second) = app
        .send(
            "POST",
            &format!("/projects/{}/components", t.project),
            Some(json!({ "name": "Second" })),
        )
        .await;
    let second = second["id"].as_str().unwrap().to_owned();

    // The feature moves to the other component, with its models.
    let (st, moved) = app
        .send(
            "POST",
            &format!("/features/{}/move", t.feature),
            Some(json!({ "componentId": second })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{moved}");
    assert_eq!(moved["componentId"], second.as_str());
    let (_, listed) = app
        .send("GET", &format!("/components/{second}/features"), None)
        .await;
    assert_eq!(listed["items"].as_array().unwrap().len(), 1);
    let (_, old) = app
        .send(
            "GET",
            &format!("/components/{}/features", t.component),
            None,
        )
        .await;
    assert!(old["items"].as_array().unwrap().is_empty());
    let (st, _) = app.send("GET", &format!("/models/{}", t.model), None).await;
    assert_eq!(st, StatusCode::OK);

    // A test case moves to a second feature.
    let (_, target) = app
        .send(
            "POST",
            &format!("/components/{second}/features"),
            Some(json!({ "name": "Target" })),
        )
        .await;
    let target = target["id"].as_str().unwrap().to_owned();
    let (_, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({ "name": "Case", "steps": [{ "action": "a", "expected": "b" }] })),
        )
        .await;
    let id = tc["id"].as_str().unwrap();
    let (st, moved) = app
        .send(
            "POST",
            &format!("/test-cases/{id}/move"),
            Some(json!({ "featureId": target })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{moved}");
    assert_eq!(moved["featureId"], target.as_str());
    let (_, here) = app
        .send("GET", &format!("/features/{target}/test-cases"), None)
        .await;
    assert_eq!(here["items"].as_array().unwrap().len(), 1);
    let (_, gone) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    assert!(gone["items"].as_array().unwrap().is_empty());

    // Unknown targets are not found.
    let (st, _) = app
        .send(
            "POST",
            &format!("/test-cases/{id}/move"),
            Some(json!({ "featureId": uuid::Uuid::new_v4() })),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

async fn job_done(app: &common::App, job: &Value) -> Value {
    let path = format!("/jobs/{}", job["id"].as_str().unwrap());
    for _ in 0..200 {
        let (_, v) = app.send("GET", &path, None).await;
        if v["status"] == "failed" || v["status"] == "succeeded" {
            return v;
        }
        tokio::time::sleep(Duration::from_millis(25)).await;
    }
    panic!("job {path} did not finish");
}

#[tokio::test]
async fn feature_proposals_store_nothing_until_accepted_and_each_is_decided_once() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let stub = common::Stub::start().await;
    let (st, v) = app
        .send(
            "PUT",
            "/settings/ai",
            Some(json!({ "provider": "openai-compatible", "baseUrl": stub.base, "model": "m", "apiKey": "sk-1" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    stub.answer(json!({ "proposals": [
        { "rationale": "covers the happy path", "testCase": { "name": "AI case one",
            "steps": [{ "action": "log in", "expected": "home" }] } },
        { "rationale": "covers the lockout", "testCase": { "name": "AI case two",
            "steps": [{ "action": "fail 3 times", "expected": "locked" }] } }
    ] }));

    let (st, job) = app
        .send(
            "POST",
            "/ai/proposals",
            Some(json!({ "kind": "test-cases", "featureId": t.feature, "count": 2 })),
        )
        .await;
    assert_eq!(st, StatusCode::ACCEPTED, "{job}");
    let done = job_done(&app, &job).await;
    assert_eq!(done["status"], "succeeded", "{done}");
    let ids: Vec<String> = done["proposalIds"]
        .as_array()
        .unwrap()
        .iter()
        .map(|i| i.as_str().unwrap().to_owned())
        .collect();
    assert_eq!(ids.len(), 2, "{done}");

    // Rule 8: pending proposals are not test cases.
    let (_, cases) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    assert!(cases["items"].as_array().unwrap().is_empty());
    let (_, pending) = app
        .send(
            "GET",
            &format!("/projects/{}/proposals?status=pending", t.project),
            None,
        )
        .await;
    assert_eq!(pending["items"].as_array().unwrap().len(), 2);

    // Accept one: it becomes a test case with the proposal's content.
    let (st, accepted) = app
        .send("POST", &format!("/proposals/{}/accept", ids[0]), None)
        .await;
    assert_eq!(st, StatusCode::OK, "{accepted}");
    assert_eq!(accepted["status"], "accepted");
    let (_, cases) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    let cases = cases["items"].as_array().unwrap();
    assert_eq!(cases.len(), 1);
    assert_eq!(cases[0]["origin"], "ai");

    // Reject the other: nothing is stored.
    let (st, rejected) = app
        .send(
            "POST",
            &format!("/proposals/{}/reject", ids[1]),
            Some(json!({ "reason": "duplicate" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{rejected}");
    assert_eq!(rejected["status"], "rejected");
    let (_, cases) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    assert_eq!(cases["items"].as_array().unwrap().len(), 1);

    // A decided proposal cannot be decided again.
    for path in [
        format!("/proposals/{}/accept", ids[0]),
        format!("/proposals/{}/reject", ids[1]),
        format!("/proposals/{}/accept", ids[1]),
    ] {
        let (st, _) = app.send("POST", &path, None).await;
        assert!(
            st == StatusCode::CONFLICT || st == StatusCode::UNPROCESSABLE_ENTITY,
            "{path}: {st}"
        );
    }
}

#[tokio::test]
async fn test_data_proposals_change_nothing_until_accepted_then_set_partitions() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let stub = common::Stub::start().await;
    let (st, v) = app
        .send(
            "PUT",
            "/settings/ai",
            Some(json!({ "provider": "openai-compatible", "baseUrl": stub.base, "model": "m", "apiKey": "sk-1" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (st, model) = app
        .send(
            "POST",
            &format!("/features/{}/models", t.feature),
            Some(json!({
                "name": "Age gate",
                "variables": [{ "name": "age", "type": "integer" }],
                "states": [{ "name": "Start", "kind": "initial" }, { "name": "Done", "kind": "final" }],
                "transitions": []
            })),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{model}");
    let model_id = model["id"].as_str().unwrap().to_owned();

    // A test-data proposal needs a model.
    let (st, _) = app
        .send(
            "POST",
            "/ai/proposals",
            Some(json!({ "kind": "test-data", "featureId": t.feature })),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);

    stub.answer(
        json!({ "proposals": [{ "rationale": "age bands", "testData": { "variables": [
        { "name": "age", "partitions": [
            { "name": "negative", "valid": false, "min": -1000, "max": -1 },
            { "name": "adult", "valid": true, "min": 18, "max": 120 } ] } ] } }] }),
    );
    let (st, job) = app
        .send(
            "POST",
            "/ai/proposals",
            Some(json!({ "kind": "test-data", "featureId": t.feature, "modelId": model_id })),
        )
        .await;
    assert_eq!(st, StatusCode::ACCEPTED, "{job}");
    let done = job_done(&app, &job).await;
    assert_eq!(done["status"], "succeeded", "{done}");
    let id = done["proposalIds"][0].as_str().unwrap().to_owned();

    // Rule 8: the model is untouched while the proposal is pending.
    let (_, before) = app.send("GET", &format!("/models/{model_id}"), None).await;
    assert!(
        before["variables"][0].get("partitions").is_none(),
        "{before}"
    );
    let version = before["version"].clone();

    let (st, accepted) = app
        .send("POST", &format!("/proposals/{id}/accept"), None)
        .await;
    assert_eq!(st, StatusCode::OK, "{accepted}");
    let (_, after) = app.send("GET", &format!("/models/{model_id}"), None).await;
    assert_eq!(
        after["variables"][0]["partitions"]
            .as_array()
            .unwrap()
            .len(),
        2,
        "{after}"
    );
    assert_ne!(after["version"], version);
}

#[tokio::test]
async fn a_test_data_proposal_for_an_unknown_variable_is_rejected_at_parse() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let stub = common::Stub::start().await;
    app.send(
        "PUT",
        "/settings/ai",
        Some(json!({ "provider": "openai-compatible", "baseUrl": stub.base, "model": "m", "apiKey": "sk-1" })),
    )
    .await;
    stub.answer(json!({ "proposals": [{ "testData": { "variables": [
        { "name": "ghost", "partitions": [{ "name": "x", "min": 1, "max": 2 }] }] } }] }));
    let (_, job) = app
        .send(
            "POST",
            "/ai/proposals",
            Some(json!({ "kind": "test-data", "featureId": t.feature, "modelId": t.model })),
        )
        .await;
    let done = job_done(&app, &job).await;
    assert_eq!(done["status"], "failed", "{done}");
}
