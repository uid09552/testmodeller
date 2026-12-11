//! Data tables on test cases: validation, expansion, Gherkin and Playwright exports (ADR 0076). Requires Postgres.

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};
use tm_api::results_import::find_tag;

fn body(name: &str, table: Value, transition: Option<(&str, &str)>) -> Value {
    let mut v = json!({
        "name": name, "tags": ["smoke"], "priority": "high",
        "steps": [
            { "action": "Sign in as <user> with <pw>", "expected": "Hello <user>" },
            { "action": "Sign out", "expected": "Signed out" }
        ],
        "dataTable": table,
    });
    if let Some((model, t)) = transition {
        v["assignments"] = json!([{ "modelId": model, "transitionId": t }]);
    }
    v
}

fn table() -> Value {
    json!({ "columns": ["user", "pw"], "rows": [["ann", "x1"], ["bob", "p|q"], ["cy", "z"]] })
}

#[tokio::test]
async fn a_data_table_is_validated_stored_and_cleared_by_a_put_without_it() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let path = format!("/features/{}/test-cases", t.feature);

    for bad in [
        json!({ "columns": [], "rows": [["a"]] }),
        json!({ "columns": ["a b"], "rows": [["x"]] }),
        json!({ "columns": ["a", "A"], "rows": [["x", "y"]] }),
        json!({ "columns": ["a"], "rows": [["x", "y"]] }),
        json!({ "columns": ["a"], "rows": [] }),
        json!({ "columns": ["a"], "rows": vec![vec!["x"]; 51] }),
    ] {
        let (status, _) = app
            .send("POST", &path, Some(body("Bad", bad.clone(), None)))
            .await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY, "{bad}");
    }

    let (status, tc) = app
        .send("POST", &path, Some(body("Login", table(), None)))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{tc}");
    assert_eq!(tc["dataTable"], table());
    let id = tc["id"].as_str().unwrap();
    let (_, got) = app.send("GET", &format!("/test-cases/{id}"), None).await;
    assert_eq!(got["dataTable"], table());

    // PUT replaces the whole test case: without a table it is cleared.
    let mut no_table = body("Login", table(), None);
    no_table.as_object_mut().unwrap().remove("dataTable");
    let (status, put) = app
        .send_if_match("PUT", &format!("/test-cases/{id}"), 1, no_table)
        .await;
    assert_eq!(status, StatusCode::OK, "{put}");
    assert!(put.get("dataTable").is_none());
}

#[tokio::test]
async fn expansion_makes_one_case_per_row_with_assignments_and_adds_nothing_twice() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let transition = t.graph.transitions[0].id.to_string();
    let model = t.model.to_string();
    let (_, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(body("Login", table(), Some((&model, &transition)))),
        )
        .await;
    let id = tc["id"].as_str().unwrap();

    let (status, out) = app
        .send("POST", &format!("/test-cases/{id}/expand"), None)
        .await;
    assert_eq!(status, StatusCode::OK, "{out}");
    let created = out["created"].as_array().unwrap();
    assert_eq!(created.len(), 3);
    assert_eq!(out["skipped"], json!(0));
    assert_eq!(created[0]["name"], json!("Login [user=ann, pw=x1]"));
    assert_eq!(
        created[0]["steps"][0]["action"],
        json!("Sign in as ann with x1")
    );
    assert_eq!(created[1]["steps"][0]["expected"], json!("Hello bob"));
    assert_eq!(created[2]["steps"][1]["action"], json!("Sign out"));
    assert!(created.iter().all(|c| c.get("dataTable").is_none()));
    assert!(created
        .iter()
        .all(|c| c["tags"] == json!(["smoke"]) && c["priority"] == json!("high")));
    assert_eq!(
        created[0]["assignments"][0]["transitionId"],
        json!(transition)
    );

    let (_, again) = app
        .send("POST", &format!("/test-cases/{id}/expand"), None)
        .await;
    assert_eq!(again["created"].as_array().unwrap().len(), 0);
    assert_eq!(again["skipped"], json!(3));

    // A case without a table cannot be expanded.
    let (_, plain) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(json!({ "name": "Plain", "steps": [] })),
        )
        .await;
    let (status, _) = app
        .send(
            "POST",
            &format!("/test-cases/{}/expand", plain["id"].as_str().unwrap()),
            None,
        )
        .await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
}

#[tokio::test]
async fn gherkin_has_a_scenario_outline_with_examples_and_playwright_a_loop() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let (_, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", t.feature),
            Some(body("Login", table(), None)),
        )
        .await;
    let id: uuid::Uuid = tc["id"].as_str().unwrap().parse().unwrap();

    let (status, g) = app
        .get_text(&format!("/projects/{}/export?format=gherkin", t.project))
        .await;
    assert_eq!(status, StatusCode::OK);
    assert!(g.contains("Scenario Outline: Login"), "{g}");
    assert!(g.contains("When Sign in as <user> with <pw>"));
    assert!(g.contains("Examples:\n      | user | pw |\n      | ann | x1 |\n      | bob | p\\|q |\n      | cy | z |"), "{g}");
    assert_eq!(find_tag(&g), Some(id));

    let (_, p) = app
        .get_text(&format!("/projects/{}/export?format=playwright", t.project))
        .await;
    assert!(p.contains("const fill = (text: string"));
    assert!(p.contains(r#"for (const row of ["#));
    assert!(p.contains(r#"{ "user": "bob", "pw": "p|q" }"#));
    assert!(p.contains(r#"test("Login" + " [" + Object.values(row).join(", ") + "] " + "@tm-"#));
    assert!(p.contains(r#"await test.step(fill("Sign in as <user> with <pw>", row)"#));

    // A project without tables keeps the old skeleton (no helper).
    let other = common::tree(&app.store, "dev").await;
    let (_, plain) = app
        .get_text(&format!(
            "/projects/{}/export?format=playwright",
            other.project
        ))
        .await;
    assert!(!plain.contains("const fill"));
}

#[tokio::test]
async fn expanding_another_tenants_test_case_is_not_found() {
    let app = common::app().await;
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
                data_table: Some(tm_domain::DataTable {
                    columns: vec!["a".into()],
                    rows: vec![vec!["1".into()]],
                }),
            },
            tm_domain::Origin::Manual,
            &[],
            &[],
        )
        .await
        .unwrap()
        .audit
        .id;
    let (status, _) = app
        .send("POST", &format!("/test-cases/{foreign}/expand"), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
