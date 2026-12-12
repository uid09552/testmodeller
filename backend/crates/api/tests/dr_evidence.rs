//! Evidence files of a disaster recovery plan (ADR 0080): limits, safe download, audit, tenancy, package.

mod common;

use std::io::Cursor;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tower::ServiceExt;

const PNG: &[u8] = b"\x89PNG\r\n\x1a\nxxxx";

async fn raw(
    app: &common::App,
    method: &str,
    path: &str,
    body: Vec<u8>,
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let req = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"))
        .header("content-type", "application/octet-stream")
        .body(Body::from(body))
        .unwrap();
    let res = app.router.clone().oneshot(req).await.unwrap();
    let (status, headers) = (res.status(), res.headers().clone());
    let bytes = res.into_body().collect().await.unwrap().to_bytes().to_vec();
    (status, headers, bytes)
}

async fn service(app: &common::App) -> String {
    let (_, p) = app
        .send("POST", "/projects", Some(json!({ "name": "S" })))
        .await;
    let id = p["id"].as_str().unwrap().to_owned();
    app.send("POST", &format!("/projects/{id}/dr"), None).await;
    id
}

async fn item(app: &common::App, s: &str, kind: &str, body: Value) -> String {
    let (st, v) = app
        .send("POST", &format!("/projects/{s}/dr/{kind}"), Some(body))
        .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    v["id"].as_str().unwrap().to_owned()
}

fn json_of(b: &[u8]) -> Value {
    serde_json::from_slice(b).unwrap_or(Value::Null)
}

#[tokio::test]
async fn files_are_stored_served_as_downloads_audited_and_counted_in_the_package() {
    let app = common::app().await;
    let s = service(&app).await;
    let t = item(
        &app,
        &s,
        "tests",
        json!({ "name": "Failover", "testType": "tabletop" }),
    )
    .await;
    let rb = item(
        &app,
        &s,
        "runbooks",
        json!({ "name": "R", "steps": [{ "title": "one" }] }),
    )
    .await;
    let (_, run) = app
        .send(
            "POST",
            &format!("/projects/{s}/dr/runs"),
            Some(json!({ "runbookId": rb })),
        )
        .await;
    let (run_id, step) = (
        run["id"].as_str().unwrap().to_owned(),
        run["steps"][0]["id"].as_str().unwrap().to_owned(),
    );

    // a screenshot on the test, a log on a step of the run
    let (st, _, b) = raw(
        &app,
        "POST",
        &format!("/projects/{s}/dr/evidence?targetKind=test&targetId={t}&name=../shot%201.png"),
        PNG.to_vec(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{}", String::from_utf8_lossy(&b));
    let file = json_of(&b);
    assert_eq!(file["name"], "shot 1.png");
    assert_eq!(file["contentType"], "image/png");
    assert_eq!(file["sha256"].as_str().unwrap().len(), 64);
    let id = file["id"].as_str().unwrap();
    let (st, _, b) = raw(
        &app,
        "POST",
        &format!(
            "/projects/{s}/dr/evidence?targetKind=run&targetId={run_id}&stepId={step}&name=restore.log"
        ),
        b"restored\n".to_vec(),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{}", String::from_utf8_lossy(&b));

    // listed per target and for the plan; the bytes are not in the list
    let (_, v) = app
        .send(
            "GET",
            &format!("/projects/{s}/dr/evidence?targetKind=test&targetId={t}"),
            None,
        )
        .await;
    assert_eq!(v.as_array().unwrap().len(), 1);
    assert!(v[0].get("data").is_none());
    let (_, all) = app
        .send("GET", &format!("/projects/{s}/dr/evidence"), None)
        .await;
    assert_eq!(all.as_array().unwrap().len(), 2);

    // download: attachment, nosniff, sandboxed, same bytes
    let (st, h, bytes) = raw(
        &app,
        "GET",
        &format!("/projects/{s}/dr/evidence/{id}"),
        vec![],
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(bytes, PNG);
    assert!(h["content-disposition"]
        .to_str()
        .unwrap()
        .starts_with("attachment"));
    assert_eq!(h["x-content-type-options"], "nosniff");
    assert!(h["content-security-policy"]
        .to_str()
        .unwrap()
        .contains("sandbox"));

    // the package holds both files and a manifest with checksums
    let (st, h, zip_bytes) = raw(
        &app,
        "GET",
        &format!("/projects/{s}/dr/evidence-package"),
        vec![],
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(h["content-type"], "application/zip");
    let zip = zip::ZipArchive::new(Cursor::new(zip_bytes)).unwrap();
    assert_eq!(zip.len(), 3);

    // the audit trail has entries, without names or content
    let (_, audit) = app
        .send("GET", &format!("/projects/{s}/dr/audit"), None)
        .await;
    let text = audit.to_string();
    assert!(text.contains("upload") && text.contains("download") && text.contains("export"));
    assert!(!text.contains("shot") && !text.contains("restored"));

    // delete, and a deleted test takes its files along
    let (st, _, _) = raw(
        &app,
        "DELETE",
        &format!("/projects/{s}/dr/evidence/{id}"),
        vec![],
    )
    .await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let (st, _, _) = raw(
        &app,
        "GET",
        &format!("/projects/{s}/dr/evidence/{id}"),
        vec![],
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    raw(
        &app,
        "POST",
        &format!("/projects/{s}/dr/evidence?targetKind=test&targetId={t}&name=a.txt"),
        b"x".to_vec(),
    )
    .await;
    app.send("DELETE", &format!("/projects/{s}/dr/tests/{t}"), None)
        .await;
    let (_, all) = app
        .send("GET", &format!("/projects/{s}/dr/evidence"), None)
        .await;
    assert_eq!(
        all.as_array().unwrap().len(),
        1,
        "only the run's log is left"
    );
}

#[tokio::test]
async fn unsafe_or_oversized_files_and_wrong_targets_are_refused() {
    let app = common::app().await;
    let s = service(&app).await;
    let t = item(
        &app,
        &s,
        "tests",
        json!({ "name": "T", "testType": "tabletop" }),
    )
    .await;
    let up =
        |name: &str| format!("/projects/{s}/dr/evidence?targetKind=test&targetId={t}&name={name}");
    for (name, body, want) in [
        ("page.html", b"<script>alert(1)</script>".to_vec(), 422),
        ("pic.svg", b"<svg onload=alert(1)/>".to_vec(), 422),
        ("fake.png", b"<html>".to_vec(), 422),
        ("empty.txt", vec![], 422),
        ("big.txt", vec![b'a'; 5 * 1024 * 1024 + 1], 413),
    ] {
        let (st, _, b) = raw(&app, "POST", &up(name), body).await;
        assert_eq!(st.as_u16(), want, "{name}: {}", String::from_utf8_lossy(&b));
    }
    // target kind, missing target, a step on a test
    for q in [
        format!("targetKind=element&targetId={t}&name=a.txt"),
        "name=a.txt".to_owned(),
        format!("targetKind=test&targetId={t}&stepId={t}&name=a.txt"),
        format!(
            "targetKind=test&targetId={}&name=a.txt",
            uuid::Uuid::new_v4()
        ),
    ] {
        let (st, _, _) = raw(
            &app,
            "POST",
            &format!("/projects/{s}/dr/evidence?{q}"),
            b"x".to_vec(),
        )
        .await;
        assert!(
            st == StatusCode::UNPROCESSABLE_ENTITY || st == StatusCode::NOT_FOUND,
            "{q}: {st}"
        );
    }
    // 25 per item
    for i in 0..25 {
        let (st, _, _) = raw(&app, "POST", &up(&format!("f{i}.txt")), b"x".to_vec()).await;
        assert_eq!(st, StatusCode::CREATED, "{i}");
    }
    let (st, _, _) = raw(&app, "POST", &up("more.txt"), b"x".to_vec()).await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn another_tenants_plan_files_and_targets_are_not_found() {
    let app = common::app().await;
    let mine = service(&app).await;
    let my_test = item(
        &app,
        &mine,
        "tests",
        json!({ "name": "T", "testType": "tabletop" }),
    )
    .await;
    // theirs, made through storage
    let theirs = app
        .store
        .create_project(
            "someone-else",
            tm_storage::NamedFields {
                name: "Theirs".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    app.store.create_dr_plan(theirs, None).await.unwrap();
    let their_test = app
        .store
        .create_dr_item(
            theirs,
            tm_domain::dr::ItemKind::Test,
            &json!({ "name": "T", "testType": "tabletop", "status": "planned" }),
        )
        .await
        .unwrap();
    let file = app
        .store
        .create_dr_evidence(
            theirs,
            &tm_storage::NewEvidence {
                target_kind: "test",
                target_id: their_test.id,
                step_id: None,
                name: "x.txt",
                content_type: "text/plain",
                sha256: "0",
                data: b"secret",
                uploaded_by: None,
            },
        )
        .await
        .unwrap();

    // their plan through the path
    for (m, p) in [
        ("GET", format!("/projects/{theirs}/dr/evidence")),
        ("GET", format!("/projects/{theirs}/dr/evidence/{}", file.id)),
        (
            "DELETE",
            format!("/projects/{theirs}/dr/evidence/{}", file.id),
        ),
        ("GET", format!("/projects/{theirs}/dr/evidence-package")),
    ] {
        let (st, _, _) = raw(&app, m, &p, vec![]).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{m} {p}");
    }
    // their target through the query, and their file through my plan
    let (st, _, _) = raw(
        &app,
        "POST",
        &format!(
            "/projects/{mine}/dr/evidence?targetKind=test&targetId={}&name=a.txt",
            their_test.id
        ),
        b"x".to_vec(),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _, _) = raw(
        &app,
        "GET",
        &format!("/projects/{mine}/dr/evidence/{}", file.id),
        vec![],
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _, _) = raw(
        &app,
        "GET",
        &format!(
            "/projects/{mine}/dr/evidence?targetKind=test&targetId={}",
            their_test.id
        ),
        vec![],
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let _ = my_test;
}
