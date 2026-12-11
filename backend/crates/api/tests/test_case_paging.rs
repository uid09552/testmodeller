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
            json!(["unit", "negative"])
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
    let (_, p) = app.send("GET", "/test-cases?category=unit", None).await;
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
                data_table: None,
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
        assert!(p["items"].as_array().is_some());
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

async fn make_linked(app: &common::App, feature: uuid::Uuid, name: &str, body: Value) -> Value {
    let mut b = json!({"name": name, "steps": []});
    b.as_object_mut()
        .unwrap()
        .extend(body.as_object().unwrap().clone());
    let (st, v) = app
        .send("POST", &format!("/features/{feature}/test-cases"), Some(b))
        .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    v
}

fn counts(v: &Value, key: &str) -> Vec<(String, i64)> {
    v[key]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| {
            (
                x["key"].as_str().unwrap().to_owned(),
                x["count"].as_i64().unwrap(),
            )
        })
        .collect()
}

/// Excel-style filters, groups and Azure DevOps links (ADR 0070).
#[tokio::test]
async fn facets_groups_and_azure_devops_links() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let ado = "https://dev.azure.com/org/proj/_workitems/edit/42";
    make_linked(
        &app,
        t.feature,
        "A",
        json!({"backlogUrl": ado, "tags": ["unit", "negative"]}),
    )
    .await;
    make_linked(
        &app,
        t.feature,
        "B",
        json!({"implementationUrl": "https://org.visualstudio.com/p/_git/r", "tags": ["unit"]}),
    )
    .await;
    make_linked(
        &app,
        t.feature,
        "C",
        json!({"backlogUrl": "https://example.com/browse/X-1", "tags": ["integration"]}),
    )
    .await;
    make_linked(&app, t.feature, "D", json!({"status": "approved"})).await;

    let (st, g) = app.send("GET", "/test-cases/groups?by=links", None).await;
    assert_eq!(st, StatusCode::OK, "{g}");
    assert_eq!(g["total"], 4);
    assert_eq!(
        counts(&g, "groups"),
        [
            ("azure-devops".to_owned(), 2),
            ("none".to_owned(), 1),
            ("other-link".to_owned(), 1)
        ]
    );
    assert_eq!(g["groups"][0]["label"], "Azure DevOps");

    let (_, p) = app
        .send("GET", "/test-cases?links=azure-devops", None)
        .await;
    assert_eq!(p["total"], 2);
    let (_, p) = app
        .send("GET", "/test-cases?links=azure-devops,none", None)
        .await;
    assert_eq!(p["total"], 3);

    // The column's own filter is ignored in its facet, the other filters apply.
    let (_, f) = app
        .send(
            "GET",
            "/test-cases/facets?field=category&category=unit&polarity=positive",
            None,
        )
        .await;
    assert_eq!(
        counts(&f, "values"),
        [
            ("feature".to_owned(), 1),
            ("integration".to_owned(), 1),
            ("unit".to_owned(), 1)
        ]
    );
    let (_, f) = app
        .send("GET", "/test-cases/facets?field=status&category=unit", None)
        .await;
    assert_eq!(counts(&f, "values"), [("draft".to_owned(), 2)]);
    let (_, f) = app
        .send("GET", "/test-cases/facets?field=polarity", None)
        .await;
    assert_eq!(
        counts(&f, "values"),
        [("negative".to_owned(), 1), ("positive".to_owned(), 3)]
    );
    let (_, f) = app
        .send("GET", "/test-cases/facets?field=feature", None)
        .await;
    assert_eq!(f["values"][0]["label"], "F");

    let (_, p) = app
        .send("GET", "/test-cases?sort=type:asc&limit=1", None)
        .await;
    assert_eq!(
        p["items"][0]["testCase"]["name"], "A",
        "negative sorts before positive when ascending"
    );

    for bad in [
        "/test-cases/facets",
        "/test-cases/facets?field=x",
        "/test-cases/groups?by=model",
        "/test-cases?status=gone",
        "/test-cases?category=x",
        "/test-cases?projectId=nope",
    ] {
        let (st, _) = app.send("GET", bad, None).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn facets_and_groups_never_count_another_tenants_test_cases() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "other").await;
    make_linked(&app, mine.feature, "Mine", json!({})).await;
    let other = app
        .store
        .create_test_case(
            theirs.feature,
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
        .unwrap();
    let _ = other;
    let (_, g) = app.send("GET", "/test-cases/groups?by=project", None).await;
    assert_eq!(g["total"], 1);
    for q in [
        format!(
            "/test-cases/facets?field=status&projectId={}",
            theirs.project
        ),
        format!("/test-cases/groups?by=feature&featureId={}", theirs.feature),
        format!(
            "/test-cases/groups?by=feature&componentId={},{}",
            mine.component, theirs.component
        ),
    ] {
        let (st, _) = app.send("GET", &q, None).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{q}");
    }
}
