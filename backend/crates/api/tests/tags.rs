//! Tags on every kind of element over HTTP (ADR 0046): set, kept, cleared, cleaned, refused
//! when over the limits, and found by search. Requires Docker (or `TM_TEST_PG_URL`).

mod common;

use axum::http::StatusCode;
use common::{app, App};
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

fn version(v: &Value) -> i64 {
    v["version"].as_i64().unwrap()
}

async fn created(app: &App, path: &str, body: Value) -> Value {
    let (status, v) = app.send("POST", path, Some(body)).await;
    assert_eq!(status, StatusCode::CREATED, "{path}: {v}");
    v
}

/// PATCH with the element's current version; returns the new body.
async fn patched(app: &App, path: &str, current: &Value, body: Value) -> Value {
    let (status, v) = app
        .send_if_match("PATCH", path, version(current), body)
        .await;
    assert_eq!(status, StatusCode::OK, "{path}: {v}");
    v
}

#[tokio::test]
async fn projects_components_features_and_models_carry_tags() {
    let app = app().await;

    let project = created(
        &app,
        "/projects",
        json!({ "name": "Shop", "tags": [" Payments ", "payments", "regulated", ""] }),
    )
    .await;
    assert_eq!(
        project["tags"],
        json!(["Payments", "regulated"]),
        "trimmed, de-duplicated ignoring case, order kept"
    );
    let pid = id(&project);

    // An update without tags keeps them; an empty list clears them.
    let p = patched(
        &app,
        &format!("/projects/{pid}"),
        &project,
        json!({ "name": "Shop 2" }),
    )
    .await;
    assert_eq!(p["tags"], json!(["Payments", "regulated"]));
    let p = patched(
        &app,
        &format!("/projects/{pid}"),
        &p,
        json!({ "name": "Shop 2", "tags": [] }),
    )
    .await;
    assert_eq!(p["tags"], json!([]));
    let (_, read) = app.send("GET", &format!("/projects/{pid}"), None).await;
    assert_eq!(read["tags"], json!([]));

    // A project made without tags reads back with an empty list, never a missing field.
    let plain = created(&app, "/projects", json!({ "name": "Plain" })).await;
    assert_eq!(plain["tags"], json!([]));

    let component = created(
        &app,
        &format!("/projects/{pid}/components"),
        json!({ "name": "API", "tags": ["backend"] }),
    )
    .await;
    assert_eq!(component["tags"], json!(["backend"]));
    let cid = id(&component);
    let c = patched(
        &app,
        &format!("/components/{cid}"),
        &component,
        json!({ "name": "API v2" }),
    )
    .await;
    assert_eq!(c["tags"], json!(["backend"]));

    let feature = created(
        &app,
        &format!("/components/{cid}/features"),
        json!({ "name": "Checkout", "tags": ["  Pay  ", "pay"] }),
    )
    .await;
    assert_eq!(
        feature["tags"],
        json!(["Pay"]),
        "features use the same rule now"
    );
    let fid = id(&feature);

    let model = created(
        &app,
        &format!("/features/{fid}/models"),
        json!({ "name": "Flow", "tags": ["release-2"],
                "states": [{ "id": uuid::Uuid::new_v4(), "name": "Start", "kind": "initial" }] }),
    )
    .await;
    assert_eq!(model["tags"], json!(["release-2"]));
    let mid = id(&model);
    let m = patched(
        &app,
        &format!("/models/{mid}"),
        &model,
        json!({ "description": "d" }),
    )
    .await;
    assert_eq!(
        m["tags"],
        json!(["release-2"]),
        "metadata update without tags keeps them"
    );
    let m = patched(
        &app,
        &format!("/models/{mid}"),
        &m,
        json!({ "tags": ["release-3", "smoke"] }),
    )
    .await;
    assert_eq!(m["tags"], json!(["release-3", "smoke"]));

    // The list endpoints show them too.
    let (_, models) = app
        .send("GET", &format!("/features/{fid}/models"), None)
        .await;
    assert_eq!(models[0]["tags"], json!(["release-3", "smoke"]));
    let (_, comps) = app
        .send("GET", &format!("/projects/{pid}/components"), None)
        .await;
    assert_eq!(comps["items"][0]["tags"], json!(["backend"]));

    // Search finds components, features and models by tag.
    let (status, hits) = app
        .send("GET", &format!("/projects/{pid}/search?q=BACKEND"), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{hits}");
    assert!(hits.as_array().unwrap().iter().any(|h| h["id"] == cid));
    let (_, hits) = app
        .send("GET", &format!("/projects/{pid}/search?q=release-3"), None)
        .await;
    assert!(hits.as_array().unwrap().iter().any(|h| h["id"] == mid));
    let (_, hits) = app
        .send("GET", &format!("/projects/{pid}/search?q=pay"), None)
        .await;
    assert!(hits.as_array().unwrap().iter().any(|h| h["id"] == fid));
}

#[tokio::test]
async fn tags_over_the_limits_are_refused_with_a_message_that_says_what_to_do() {
    let app = app().await;
    let long = "x".repeat(41);
    let (status, v) = app
        .send(
            "POST",
            "/projects",
            Some(json!({ "name": "P", "tags": [long] })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{v}");
    assert_eq!(v["errors"][0]["field"], "tags");
    assert!(
        v["errors"][0]["message"]
            .as_str()
            .unwrap()
            .contains("shorten"),
        "{v}"
    );

    let many: Vec<String> = (0..21).map(|i| format!("t{i}")).collect();
    let (status, v) = app
        .send(
            "POST",
            "/projects",
            Some(json!({ "name": "P", "tags": many })),
        )
        .await;
    assert_eq!(status, StatusCode::BAD_REQUEST, "{v}");
    assert_eq!(v["errors"][0]["field"], "tags");

    // Exactly at the limits is fine.
    let at_limit: Vec<String> = (0..20).map(|i| format!("{i:0>40}")).collect();
    let (status, v) = app
        .send(
            "POST",
            "/projects",
            Some(json!({ "name": "P", "tags": at_limit })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{v}");
    assert_eq!(v["tags"].as_array().unwrap().len(), 20);

    // Nothing was stored by the refused calls.
    let (_, list) = app.send("GET", "/projects", None).await;
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn threat_models_and_test_cases_carry_tags() {
    let app = app().await;
    let project = created(&app, "/projects", json!({ "name": "P" })).await;
    let pid = id(&project);

    let tm = created(
        &app,
        &format!("/projects/{pid}/threat-model"),
        json!({ "name": "TM", "scope": "all", "tags": ["pci"] }),
    )
    .await;
    assert_eq!(tm["tags"], json!(["pci"]));
    let tid = id(&tm);

    // PUT replaces the text fields, but absent tags keep the stored ones.
    let (status, kept) = app
        .send_if_match(
            "PUT",
            &format!("/threat-models/{tid}"),
            version(&tm),
            json!({ "name": "TM 2", "scope": "all" }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{kept}");
    assert_eq!(kept["tags"], json!(["pci"]));
    let (status, set) = app
        .send_if_match(
            "PUT",
            &format!("/threat-models/{tid}"),
            version(&kept),
            json!({ "name": "TM 2", "scope": "all", "tags": ["pci", "GDPR", "gdpr"] }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{set}");
    assert_eq!(set["tags"], json!(["pci", "GDPR"]));
    let (_, read) = app
        .send("GET", &format!("/threat-models/{tid}"), None)
        .await;
    assert_eq!(read["tags"], json!(["pci", "GDPR"]));

    // Test cases clean their tags the same way (they only trimmed before).
    let component = created(
        &app,
        &format!("/projects/{pid}/components"),
        json!({ "name": "C" }),
    )
    .await;
    let feature = created(
        &app,
        &format!("/components/{}/features", id(&component)),
        json!({ "name": "F" }),
    )
    .await;
    let tc = created(
        &app,
        &format!("/features/{}/test-cases", id(&feature)),
        json!({ "name": "T", "tags": [" smoke ", "SMOKE", "nightly"],
                "steps": [{ "action": "a", "expected": "b" }] }),
    )
    .await;
    assert_eq!(tc["tags"], json!(["smoke", "nightly"]));
    let (_, hits) = app
        .send("GET", &format!("/projects/{pid}/search?q=NIGHTLY"), None)
        .await;
    assert!(hits.as_array().unwrap().iter().any(|h| h["id"] == tc["id"]));
}
