//! Saved views of a project's lists (ADR 0075). Requires Postgres.

mod common;

use axum::http::StatusCode;
use serde_json::json;

#[tokio::test]
async fn views_are_saved_listed_renamed_replaced_and_deleted() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let base = format!("/projects/{}/views", t.project);

    let state =
        json!({ "filters": { "status": "open" }, "sort": { "key": "risk", "dir": "desc" } });
    let (status, v) = app
        .send(
            "POST",
            &base,
            Some(json!({ "area": "threats", "name": "Open threats", "state": state })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{v}");
    assert_eq!(v["state"], state);
    let id = v["id"].as_str().unwrap().to_owned();
    app.send(
        "POST",
        &base,
        Some(json!({ "area": "test-cases", "name": "Untested", "state": {} })),
    )
    .await;

    // Same name in the same area is a conflict; in another area it is fine.
    let (status, _) = app
        .send(
            "POST",
            &base,
            Some(json!({ "area": "threats", "name": "Open threats", "state": {} })),
        )
        .await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (status, _) = app
        .send(
            "POST",
            &base,
            Some(json!({ "area": "dr-elements", "name": "Open threats", "state": {} })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED);

    let (_, all) = app.send("GET", &base, None).await;
    assert_eq!(all.as_array().unwrap().len(), 3);
    let (_, threats) = app.send("GET", &format!("{base}?area=threats"), None).await;
    assert_eq!(threats.as_array().unwrap().len(), 1);

    // Rename keeps the state; sending a state replaces it.
    let (status, renamed) = app
        .send(
            "PUT",
            &format!("{base}/{id}"),
            Some(json!({ "name": "Open and critical" })),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{renamed}");
    assert_eq!(renamed["name"], json!("Open and critical"));
    assert_eq!(renamed["state"], state);
    let (_, replaced) = app
        .send(
            "PUT",
            &format!("{base}/{id}"),
            Some(json!({ "name": "Open and critical", "state": { "x": 1 } })),
        )
        .await;
    assert_eq!(replaced["state"], json!({ "x": 1 }));

    let (status, _) = app.send("DELETE", &format!("{base}/{id}"), None).await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = app.send("DELETE", &format!("{base}/{id}"), None).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn bad_input_is_rejected() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let base = format!("/projects/{}/views", t.project);
    for body in [
        json!({ "area": "Threats", "name": "x", "state": {} }),
        json!({ "area": "threats", "name": "   ", "state": {} }),
        json!({ "area": "threats", "name": "x", "state": [1] }),
        json!({ "area": "threats", "name": "x".repeat(61), "state": {} }),
        json!({ "area": "threats", "name": "x", "state": { "big": "y".repeat(20_000) } }),
    ] {
        let (status, _) = app.send("POST", &base, Some(body.clone())).await;
        assert!(
            status == StatusCode::UNPROCESSABLE_ENTITY || status == StatusCode::BAD_REQUEST,
            "{body}: {status}"
        );
    }
}

#[tokio::test]
async fn another_tenants_views_are_not_found_and_a_view_of_another_project_is_not_reachable() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "someone-else").await;
    let other_base = format!("/projects/{}/views", theirs.project);
    for (method, body) in [
        ("GET", None),
        (
            "POST",
            Some(json!({ "area": "threats", "name": "x", "state": {} })),
        ),
    ] {
        let (status, _) = app.send(method, &other_base, body).await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method}");
    }
    let view = app
        .store
        .create_view(theirs.project, "threats", "Theirs", &json!({}), None)
        .await
        .unwrap();
    for method in ["PUT", "DELETE"] {
        let (status, _) = app
            .send(
                method,
                &format!("{other_base}/{}", view.id),
                Some(json!({ "name": "y" })),
            )
            .await;
        assert_eq!(status, StatusCode::NOT_FOUND, "{method}");
    }
    // Their view id under my project is not found either.
    let (status, _) = app
        .send(
            "DELETE",
            &format!("/projects/{}/views/{}", mine.project, view.id),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert!(
        app.store
            .list_views(theirs.project, None)
            .await
            .unwrap()
            .len()
            == 1
    );
}
