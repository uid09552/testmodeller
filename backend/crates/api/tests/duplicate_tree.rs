//! `POST /features/{id}/duplicate` and `POST /components/{id}/duplicate` (issue #127).

mod common;

use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn a_feature_is_copied_with_its_models() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;

    let (status, body) = app
        .send("POST", &format!("/features/{}/duplicate", t.feature), None)
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let copy = body["id"].as_str().unwrap().parse().unwrap();
    assert_ne!(body["id"], json!(t.feature));
    assert!(body["name"].as_str().unwrap().ends_with("(copy)"), "{body}");
    assert_eq!(body["componentId"], json!(t.component));
    assert_eq!(
        app.store.list_models(copy).await.unwrap().len(),
        app.store.list_models(t.feature).await.unwrap().len()
    );
    assert!(!app.store.list_models(copy).await.unwrap().is_empty());

    let (status, named) = app
        .send(
            "POST",
            &format!("/features/{}/duplicate", t.feature),
            Some(json!({ "name": "Second" })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{named}");
    assert_eq!(named["name"], "Second");
}

#[tokio::test]
async fn a_component_is_copied_with_features_and_models() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;

    let (status, body) = app
        .send(
            "POST",
            &format!("/components/{}/duplicate", t.component),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let copy: uuid::Uuid = body["id"].as_str().unwrap().parse().unwrap();
    assert_ne!(copy, t.component);
    let (_, features) = app
        .send("GET", &format!("/components/{copy}/features"), None)
        .await;
    let features = features["items"].as_array().unwrap();
    assert_eq!(features.len(), 1, "{features:?}");
    let fid = features[0]["id"].as_str().unwrap().parse().unwrap();
    assert_eq!(app.store.list_models(fid).await.unwrap().len(), 1);
}

#[tokio::test]
async fn another_tenants_ids_are_not_found() {
    let app = common::app().await;
    let theirs = common::tree(&app.store, "someone-else").await;
    for path in [
        format!("/features/{}/duplicate", theirs.feature),
        format!("/components/{}/duplicate", theirs.component),
    ] {
        let (status, body) = app.send("POST", &path, None).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{path}: {body}");
    }
    let page = app
        .store
        .list_features(
            theirs.component,
            None,
            tm_storage::PageRequest {
                limit: 10,
                after: None,
            },
        )
        .await
        .unwrap();
    assert_eq!(page.items.len(), 1, "nothing was copied");
}
