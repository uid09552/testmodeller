//! The tenant-wide test case list: filters, sort, random access, tenant checks and the limit (ADR 0069).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};
use sqlx::Connection;

async fn make(app: &common::App, feature: uuid::Uuid, name: &str, tags: Value) -> Value {
    let (st, v) = app
        .send(
            "POST",
            &format!("/features/{feature}/test-cases"),
            Some(json!({"name": name, "tags": tags, "steps": []})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    v
}

#[tokio::test]
async fn the_list_pages_filters_sorts_and_counts() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    for i in 0..25 {
        let tags = if i % 2 == 0 {
            json!(["feature", "positive"])
        } else {
            json!(["security", "negative"])
        };
        make(&app, t.feature, &format!("Case {i:02}"), tags).await;
    }

    let (st, p) = app
        .send("GET", "/test-cases?limit=10&offset=20", None)
        .await;
    assert_eq!(st, StatusCode::OK, "{p}");
    assert_eq!(p["total"], 25);
    assert_eq!(p["items"].as_array().unwrap().len(), 5);
    assert_eq!(p["items"][0]["testCase"]["name"], "Case 20");
    assert_eq!(p["items"][0]["projectId"], json!(t.project));
    assert!(p["items"][0]["number"].as_i64().unwrap() > 0);

    let (_, p) = app
        .send("GET", "/test-cases?polarity=negative&limit=200", None)
        .await;
    assert_eq!(p["total"], 12);
    let (_, p) = app.send("GET", "/test-cases?category=security", None).await;
    assert_eq!(p["total"], 12);
    let (_, p) = app.send("GET", "/test-cases?q=case%202", None).await;
    assert_eq!(p["total"], 5, "Case 20 to 24: {p}");
    let (_, p) = app
        .send("GET", "/test-cases?sort=name:desc&limit=1", None)
        .await;
    assert_eq!(p["items"][0]["testCase"]["name"], "Case 24");
    let (_, p) = app
        .send(
            "GET",
            &format!("/test-cases?featureId={}&links=implemented", t.feature),
            None,
        )
        .await;
    assert_eq!(p["total"], 0);

    for bad in [
        "limit=0",
        "limit=201",
        "offset=-1",
        "sort=x:asc",
        "sort=name:up",
        "links=x",
    ] {
        let (st, _) = app.send("GET", &format!("/test-cases?{bad}"), None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

/// AGENTS.md rule 10: ids in the query and rows of another tenant never show.
#[tokio::test]
async fn another_tenants_ids_and_rows_are_not_found() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "other").await;
    let case = app
        .store
        .create_test_case(
            theirs.feature,
            &tm_domain::TestCaseData {
                name: "Secret".into(),
                description: None,
                preconditions: None,
                priority: None,
                status: tm_domain::TestCaseStatus::Draft,
                tags: vec![],
                steps: vec![],
                implementation_url: None,
                backlog_url: None,
            },
            tm_domain::Origin::Manual,
            &[],
            &[],
        )
        .await
        .unwrap();
    make(&app, mine.feature, "Mine", json!([])).await;

    let (_, p) = app.send("GET", "/test-cases", None).await;
    assert_eq!(p["total"], 1);
    assert_eq!(p["items"][0]["testCase"]["name"], "Mine");
    for q in [
        format!("projectId={}", theirs.project),
        format!("featureId={}", theirs.feature),
        format!("modelId={}", theirs.model),
        format!("componentId={}", theirs.component),
    ] {
        let (st, _) = app.send("GET", &format!("/test-cases?{q}"), None).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{q}");
    }
    let _ = case;
}

#[tokio::test]
async fn a_model_lists_its_test_cases_a_page_at_a_time() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let state = t.graph.states[0].id;
    for i in 0..5 {
        let (st, v) = app
            .send(
                "POST",
                &format!("/features/{}/test-cases", t.feature),
                Some(json!({"name": format!("C{i}"), "steps": [],
                    "assignments": [{"modelId": t.model, "stateId": state}]})),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{v}");
    }
    let (_, p) = app
        .send(
            "GET",
            &format!("/models/{}/test-cases?limit=2", t.model),
            None,
        )
        .await;
    assert_eq!(p["items"].as_array().unwrap().len(), 2);
    let cursor = p["nextCursor"].as_str().unwrap();
    let (_, p2) = app
        .send(
            "GET",
            &format!("/models/{}/test-cases?limit=10&cursor={cursor}", t.model),
            None,
        )
        .await;
    assert_eq!(p2["items"].as_array().unwrap().len(), 3);
    assert!(p2["nextCursor"].is_null());
}

#[tokio::test]
async fn a_tenant_holds_at_most_100000_test_cases_and_deleting_frees_room() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let first = make(&app, t.feature, "One", json!([])).await;
    let mut db = sqlx::PgConnection::connect(&app.url).await.unwrap();
    sqlx::query("UPDATE tenant_test_case_counts SET n = 100000 WHERE tenant_id = 'dev'")
        .execute(&mut db)
        .await
        .unwrap();
    let (st, v) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({"name": "Too many", "steps": []})),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT, "{v}");
    // Another tenant is not affected.
    let other = common::tree(&app.store, "other").await;
    assert!(app.store.get_feature(other.feature).await.is_ok());

    sqlx::query("UPDATE tenant_test_case_counts SET n = 1 WHERE tenant_id = 'dev'")
        .execute(&mut db)
        .await
        .unwrap();
    let id = first["id"].as_str().unwrap();
    let (st, _) = app.send("DELETE", &format!("/test-cases/{id}"), None).await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let n: i64 =
        sqlx::query_scalar("SELECT n FROM tenant_test_case_counts WHERE tenant_id = 'dev'")
            .fetch_one(&mut db)
            .await
            .unwrap();
    assert_eq!(n, 0);
    make(&app, t.feature, "Again", json!([])).await;
}

/// A tenant at its limit (100,000 test cases) still answers every page, filter and sort quickly (ADR 0069).
#[tokio::test]
async fn a_tenant_with_100000_test_cases_pages_filters_and_sorts_fast() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let mut db = sqlx::PgConnection::connect(&app.url).await.unwrap();
    sqlx::query(
        "INSERT INTO test_cases (id, tenant_id, feature_id, name, status, tags, origin, steps)
         SELECT gen_random_uuid(), 'dev', $1, 'Case ' || lpad(i::text, 6, '0'), 'draft',
                CASE WHEN i % 3 = 0 THEN ARRAY['unit','negative'] ELSE ARRAY['feature','positive'] END,
                'manual', '[]'::jsonb
           FROM generate_series(1, 100000) i",
    )
    .bind(t.feature)
    .execute(&mut db)
    .await
    .unwrap();
    sqlx::query("ANALYZE test_cases")
        .execute(&mut db)
        .await
        .unwrap();

    for path in [
        "/test-cases?limit=100&offset=0",
        "/test-cases?limit=100&offset=99900",
        "/test-cases?limit=100&offset=50000&sort=name:desc",
        "/test-cases?limit=100&q=Case%20077",
        "/test-cases?limit=100&category=unit&polarity=negative&offset=20000",
        "/test-cases?limit=100&q=TC-90000",
    ] {
        let started = std::time::Instant::now();
        let (st, p) = app.send("GET", path, None).await;
        let took = started.elapsed();
        assert_eq!(st, StatusCode::OK, "{path}: {p}");
        assert_eq!(p["items"].as_array().is_some(), true);
        assert!(took.as_millis() < 3000, "{path} took {took:?}");
        eprintln!("{path}: {} ms, total {}", took.as_millis(), p["total"]);
    }
    let (_, p) = app.send("GET", "/test-cases?limit=1", None).await;
    assert_eq!(p["total"], 100_000);
    let (st, v) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({"name": "One too many", "steps": []})),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT, "{v}");
}
