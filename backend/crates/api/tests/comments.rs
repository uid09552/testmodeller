//! Comments on threat model items (ADR 0063).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn setup(app: &common::App) -> (String, String, String) {
    let t = common::tree(&app.store, "dev").await;
    let (_, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(json!({"name": "TM"})),
        )
        .await;
    let base = format!("/threat-models/{}", id(&tm));
    let (_, c) = app
        .send(
            "POST",
            &format!("{base}/components"),
            Some(json!({"name": "API", "type": "api", "assetIds": []})),
        )
        .await;
    let (_, th) = app
        .send(
            "POST",
            &format!("{base}/threats"),
            Some(json!({"title": "T", "category": "spoofing", "targets": [{"kind": "component", "id": id(&c)}]})),
        )
        .await;
    (base, id(&c), id(&th))
}

#[tokio::test]
async fn a_comment_is_written_assigned_resolved_and_deleted() {
    let app = common::app().await;
    let (base, comp, threat) = setup(&app).await;
    let (st, c) = app
        .send(
            "POST",
            &format!("{base}/comments"),
            Some(json!({"targetKind": "threat", "targetId": threat, "body": "  Please review  ", "assignee": "anna"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{c}");
    assert_eq!(
        (
            c["body"].as_str(),
            c["assignee"].as_str(),
            c["resolved"].as_bool()
        ),
        (Some("Please review"), Some("anna"), Some(false))
    );
    let cid = id(&c);
    app.send(
        "POST",
        &format!("{base}/comments"),
        Some(json!({"targetKind": "component", "targetId": comp, "body": "On the component"})),
    )
    .await;

    // Filter by item and by state.
    let (_, one) = app
        .send(
            "GET",
            &format!("{base}/comments?targetKind=threat&targetId={threat}"),
            None,
        )
        .await;
    assert_eq!(one.as_array().unwrap().len(), 1);
    let (_, all) = app.send("GET", &format!("{base}/comments"), None).await;
    assert_eq!(all.as_array().unwrap().len(), 2);
    let (st, _) = app
        .send("GET", &format!("{base}/comments?targetKind=threat"), None)
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Resolve, clear the assignee, then reopen.
    let (st, r) = app
        .send(
            "PATCH",
            &format!("{base}/comments/{cid}"),
            Some(json!({"resolved": true, "assignee": null})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");
    assert_eq!(
        (r["resolved"].as_bool(), r["assignee"].clone()),
        (Some(true), Value::Null)
    );
    let (_, open) = app
        .send("GET", &format!("{base}/comments?resolved=false"), None)
        .await;
    assert_eq!(open.as_array().unwrap().len(), 1);
    let (_, r) = app
        .send(
            "PATCH",
            &format!("{base}/comments/{cid}"),
            Some(json!({"resolved": false})),
        )
        .await;
    assert_eq!(r["resolved"], false);

    // An empty text is refused; the text can be edited by its author.
    let (st, _) = app
        .send(
            "PATCH",
            &format!("{base}/comments/{cid}"),
            Some(json!({"body": "  "})),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    let (st, r) = app
        .send(
            "PATCH",
            &format!("{base}/comments/{cid}"),
            Some(json!({"body": "Edited"})),
        )
        .await;
    assert_eq!((st, r["body"].as_str()), (StatusCode::OK, Some("Edited")));

    let (st, _) = app
        .send("DELETE", &format!("{base}/comments/{cid}"), None)
        .await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let (st, _) = app
        .send("DELETE", &format!("{base}/comments/{cid}"), None)
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_comment_goes_with_its_item_and_needs_an_item_of_this_model() {
    let app = common::app().await;
    let (base, _, threat) = setup(&app).await;
    let (other, _, other_threat) = setup(&app).await;
    let _ = other;
    // A threat of another model (same tenant) and an unknown id are not found.
    for target in [other_threat, uuid::Uuid::new_v4().to_string()] {
        let (st, _) = app
            .send(
                "POST",
                &format!("{base}/comments"),
                Some(json!({"targetKind": "threat", "targetId": target, "body": "x"})),
            )
            .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{target}");
    }
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/comments"),
            Some(json!({"targetKind": "nope", "targetId": threat, "body": "x"})),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    app.send(
        "POST",
        &format!("{base}/comments"),
        Some(json!({"targetKind": "threat", "targetId": threat, "body": "x"})),
    )
    .await;
    let (st, _) = app
        .send("DELETE", &format!("{base}/threats/{threat}"), None)
        .await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let (_, all) = app.send("GET", &format!("{base}/comments"), None).await;
    assert!(
        all.as_array().unwrap().is_empty(),
        "comments go with their item"
    );
}

#[tokio::test]
async fn another_tenants_comments_are_not_found() {
    let app = common::app().await;
    let project = app
        .store
        .create_project(
            "other",
            tm_storage::NamedFields {
                name: "P".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    let tm = app
        .store
        .create_threat_model(project, Default::default(), Default::default())
        .await
        .unwrap()
        .audit
        .id;
    let (st, _) = app
        .send("GET", &format!("/threat-models/{tm}/comments"), None)
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = app
        .send(
            "POST",
            &format!("/threat-models/{tm}/comments"),
            Some(json!({"targetKind": "threat", "targetId": uuid::Uuid::new_v4(), "body": "x"})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}
