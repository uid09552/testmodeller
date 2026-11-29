//! Composition of models through shared states (ADR 0030). Requires Docker.

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

/// A second model in the feature: A (initial, shared `key`) -buy-> B (final).
async fn shop_model(app: &common::App, feature: uuid::Uuid, key: &str) -> Value {
    let (st, m) = app
        .send(
            "POST",
            &format!("/features/{feature}/models"),
            Some(json!({
                "name": "Shop",
                "states": [
                    { "id": "00000000-0000-4000-8000-0000000000a1", "name": "Shop home", "kind": "initial", "sharedState": key },
                    { "id": "00000000-0000-4000-8000-0000000000a2", "name": "Cart", "kind": "final" }
                ],
                "transitions": [
                    { "from": "00000000-0000-4000-8000-0000000000a1", "to": "00000000-0000-4000-8000-0000000000a2", "event": "buy" }
                ]
            })),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{m}");
    m
}

/// Puts `key` on the state "In" of the first model.
async fn link_first_model(app: &common::App, model: uuid::Uuid, key: &str) {
    let path = format!("/models/{model}");
    let (_, m) = app.send("GET", &path, None).await;
    let mut states = m["states"].clone();
    let i = states
        .as_array()
        .unwrap()
        .iter()
        .position(|s| s["name"] == "In")
        .unwrap();
    states[i]["sharedState"] = json!(key);
    let (st, v) = app
        .send_if_match(
            "PUT",
            &path,
            m["version"].as_i64().unwrap(),
            json!({ "name": m["name"], "variables": m["variables"], "states": states, "transitions": m["transitions"] }),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["states"][i]["sharedState"], key);
}

fn events(case: &Value) -> Vec<String> {
    case["steps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["action"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn composed_generation_walks_across_linked_models_and_assigns_each_element_to_its_model() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    link_first_model(&app, t.model, "home").await;
    let shop = shop_model(&app, t.feature, "home").await;
    let shop_id = shop["id"].as_str().unwrap();
    // An unrelated model must stay out.
    let (st, _) = app
        .send(
            "POST",
            &format!("/features/{}/models", t.feature),
            Some(json!({
                "name": "Other",
                "states": [ { "id": "00000000-0000-4000-8000-0000000000b1", "name": "X", "kind": "initial", "sharedState": "elsewhere" },
                            { "id": "00000000-0000-4000-8000-0000000000b2", "name": "Y", "kind": "final" } ],
                "transitions": [ { "from": "00000000-0000-4000-8000-0000000000b1", "to": "00000000-0000-4000-8000-0000000000b2", "event": "unrelated" } ]
            })),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED);

    // Alone, the first model never buys.
    let (_, alone) = app
        .send(
            "POST",
            &format!("/models/{}/generate", t.model),
            Some(json!({ "criterion": "transition" })),
        )
        .await;
    assert!(!alone.to_string().contains("buy"));

    // Composed: the walk crosses into the shop model at the shared state.
    let (st, v) = app
        .send(
            "POST",
            &format!("/models/{}/generate", t.model),
            Some(json!({ "criterion": "transition", "compose": true, "save": true })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let cases = v["testCases"].as_array().unwrap();
    assert!(
        cases.iter().any(|c| events(c).contains(&"buy".to_owned())),
        "{v}"
    );
    assert!(!v.to_string().contains("unrelated"));
    assert!(cases
        .iter()
        .all(|c| c["tags"].as_array().unwrap().contains(&json!("composed"))));
    // Coverage is over both linked models: 3 + 1 transitions.
    assert_eq!(v["coverage"]["transitions"]["total"], 4);
    assert_eq!(v["coverage"]["transitions"]["covered"], 4);

    // Each element is assigned in its own model.
    let buying = cases
        .iter()
        .find(|c| events(c).contains(&"buy".to_owned()))
        .unwrap();
    let (_, assignments) = app
        .send(
            "GET",
            &format!("/test-cases/{}/assignments", buying["id"].as_str().unwrap()),
            None,
        )
        .await;
    let models: std::collections::BTreeSet<&str> = assignments
        .as_array()
        .unwrap()
        .iter()
        .map(|a| a["modelId"].as_str().unwrap())
        .collect();
    assert!(
        models.contains(shop_id) && models.contains(t.model.to_string().as_str()),
        "{assignments}"
    );

    // The stale-test check does not misreport composed test cases.
    let (_, stale) = app
        .send("GET", &format!("/models/{}/stale-tests", t.model), None)
        .await;
    assert!(stale.as_array().unwrap().is_empty(), "{stale}");
}

#[tokio::test]
async fn a_key_twice_in_a_model_and_conflicting_variables_are_refused() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let path = format!("/models/{}", t.model);
    let (_, m) = app.send("GET", &path, None).await;
    let mut states = m["states"].clone();
    states[0]["sharedState"] = json!("k");
    states[1]["sharedState"] = json!("k");
    let (st, v) = app
        .send_if_match(
            "PUT",
            &path,
            m["version"].as_i64().unwrap(),
            json!({ "name": m["name"], "variables": [], "states": states, "transitions": m["transitions"] }),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, issues) = app.send("POST", &format!("{path}/validate"), None).await;
    assert!(issues.to_string().contains("BAD_SHARED_STATE"), "{issues}");

    // Fix it, link two models, give the variable `n` different initial values.
    let (_, m) = app.send("GET", &path, None).await;
    let mut states = m["states"].clone();
    states[1]["sharedState"] = Value::Null;
    let (st, _) = app
        .send_if_match(
            "PUT",
            &path,
            m["version"].as_i64().unwrap(),
            json!({ "name": m["name"], "variables": [{ "name": "n", "type": "integer", "initial": 0 }],
                    "states": states, "transitions": m["transitions"] }),
        )
        .await;
    assert_eq!(st, StatusCode::OK);
    let (st, shop) = app
        .send(
            "POST",
            &format!("/features/{}/models", t.feature),
            Some(json!({
                "name": "Shop",
                "variables": [{ "name": "n", "type": "integer", "initial": 5 }],
                "states": [ { "id": "00000000-0000-4000-8000-0000000000c1", "name": "S", "kind": "initial", "sharedState": "k" },
                            { "id": "00000000-0000-4000-8000-0000000000c2", "name": "T", "kind": "final" } ],
                "transitions": [ { "from": "00000000-0000-4000-8000-0000000000c1", "to": "00000000-0000-4000-8000-0000000000c2", "event": "go" } ]
            })),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{shop}");
    let (st, v) = app
        .send(
            "POST",
            &format!("{path}/generate"),
            Some(json!({ "criterion": "transition", "compose": true })),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{v}");
    assert!(v["detail"].as_str().unwrap().contains("'n'"), "{v}");
}

#[tokio::test]
async fn composition_never_reaches_into_another_tenant() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "someone-else").await;
    link_first_model(&app, mine.model, "home").await;
    // Another tenant's model with the same key lives in its own feature: never composed.
    let (st, _) = app
        .send(
            "POST",
            &format!("/models/{}/generate", theirs.model),
            Some(json!({ "criterion": "transition", "compose": true })),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, v) = app
        .send(
            "POST",
            &format!("/models/{}/generate", mine.model),
            Some(json!({ "criterion": "transition", "compose": true })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(
        v["coverage"]["transitions"]["total"], 3,
        "only this feature's models"
    );
}
