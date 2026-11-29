//! Disaster recovery API (ADR 0032): CRUD, rules, run state machine, readiness and tenancy.
//! Dev mode runs as tenant `dev`; "someone-else" is created through storage.

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};
use tm_domain::dr::{Criticality, ServiceInput};

fn svc(name: &str) -> Value {
    json!({ "name": name, "rtoMinutes": 60, "rpoMinutes": 15, "mtpdMinutes": 240 })
}

async fn create_service(app: &common::App, name: &str) -> String {
    let (status, body) = app.send("POST", "/dr/services", Some(svc(name))).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    body["id"].as_str().unwrap().to_owned()
}

async fn create(app: &common::App, service: &str, kind: &str, body: Value) -> (StatusCode, Value) {
    app.send(
        "POST",
        &format!("/dr/services/{service}/{kind}"),
        Some(body),
    )
    .await
}

async fn foreign_service(app: &common::App) -> String {
    let input = ServiceInput {
        name: "Theirs".into(),
        description: String::new(),
        owner: String::new(),
        criticality: Criticality::Tier1,
        mtpd_minutes: None,
        rto_minutes: Some(10),
        rpo_minutes: Some(10),
    };
    app.store
        .create_dr_service("someone-else", &input, None)
        .await
        .unwrap()
        .id
        .to_string()
}

#[tokio::test]
async fn service_crud_and_objective_rules() {
    let app = common::app().await;
    let id = create_service(&app, "ERP").await;

    let (s, body) = app.send("GET", &format!("/dr/services/{id}"), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["name"], "ERP");
    assert_eq!(body["version"], 1);

    // RTO above MTPD, unknown field, empty name
    for bad in [
        json!({"name": "x", "rtoMinutes": 500, "mtpdMinutes": 60}),
        json!({"name": "x", "tenantId": "other"}),
        json!({"name": "  "}),
    ] {
        let (s, b) = app.send("POST", "/dr/services", Some(bad)).await;
        assert!(
            s == StatusCode::UNPROCESSABLE_ENTITY || s == StatusCode::BAD_REQUEST,
            "{s} {b}"
        );
    }

    // element within objectives, then lowering the service below it is refused
    let (s, b) = create(
        &app,
        &id,
        "elements",
        json!({"name": "db", "rtoMinutes": 45}),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{b}");
    let (s, b) = create(
        &app,
        &id,
        "elements",
        json!({"name": "db2", "rtoMinutes": 90}),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{b}");
    let (s, b) = app
        .send_if_match(
            "PATCH",
            &format!("/dr/services/{id}"),
            1,
            json!({"name": "ERP", "rtoMinutes": 30, "rpoMinutes": 15}),
        )
        .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{b}");
    let (s, b) = app
        .send_if_match(
            "PATCH",
            &format!("/dr/services/{id}"),
            1,
            json!({"name": "ERP 2", "rtoMinutes": 60, "rpoMinutes": 15}),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(b["version"], 2);
    // stale version
    let (s, _) = app
        .send_if_match(
            "PATCH",
            &format!("/dr/services/{id}"),
            1,
            json!({"name": "again"}),
        )
        .await;
    assert_eq!(s, StatusCode::PRECONDITION_FAILED);

    let (s, _) = app
        .send("DELETE", &format!("/dr/services/{id}"), None)
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.send("GET", &format!("/dr/services/{id}"), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // the audit trail survives the service
    let rows = app
        .store
        .list_dr_audit("dev", id.parse().unwrap())
        .await
        .unwrap();
    assert!(rows.iter().any(|r| r.action == "delete"));
}

#[tokio::test]
async fn items_are_validated_and_scoped_to_their_service() {
    let app = common::app().await;
    let a = create_service(&app, "A").await;
    let b = create_service(&app, "B").await;

    let (s, d) = create(&app, &a, "disruptions", json!({"name": "Ransomware", "category": "cyber_attack", "likelihood": 3, "impact": 4, "decision": "dr_required"})).await;
    assert_eq!(s, StatusCode::CREATED, "{d}");
    let did = d["id"].as_str().unwrap().to_owned();

    // bad enum, out of range, unknown field, unknown kind, runs are not generic
    let (s, _) = create(
        &app,
        &a,
        "disruptions",
        json!({"name": "x", "category": "meteor"}),
    )
    .await;
    assert!(s.is_client_error());
    let (s, _) = create(
        &app,
        &a,
        "disruptions",
        json!({"name": "x", "category": "other", "impact": 9}),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, _) = create(
        &app,
        &a,
        "disruptions",
        json!({"name": "x", "category": "other", "serviceId": b}),
    )
    .await;
    assert!(s.is_client_error());
    let (s, _) = create(&app, &a, "bogus", json!({})).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "PUT",
            &format!("/dr/services/{a}/runs/{did}"),
            Some(json!({})),
        )
        .await;
    assert!(s.is_client_error());

    // an item of service A is not reachable through service B
    let (s, _) = app
        .send("GET", &format!("/dr/services/{b}/disruptions/{did}"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "DELETE",
            &format!("/dr/services/{b}/disruptions/{did}"),
            None,
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "PUT",
            &format!("/dr/services/{b}/disruptions/{did}"),
            Some(json!({"name": "hijack", "category": "other"})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    // a runbook may point at a disruption of its own service only
    let rb = json!({"name": "Restore", "disruptionId": did, "steps": [{"title": "Isolate"}]});
    let (s, b_) = create(&app, &b, "runbooks", rb.clone()).await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{b_}");
    let (s, b_) = create(&app, &a, "runbooks", rb).await;
    assert_eq!(s, StatusCode::CREATED, "{b_}");
    assert!(
        b_["data"]["steps"][0]["id"].is_string(),
        "step ids are assigned"
    );

    let (s, list) = app
        .send("GET", &format!("/dr/services/{a}/runbooks"), None)
        .await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(list.as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn recovery_run_lifecycle() {
    let app = common::app().await;
    let a = create_service(&app, "A").await;
    let (_, rb) = create(
        &app,
        &a,
        "runbooks",
        json!({"name": "R", "steps": [{"title": "one"}, {"title": "two"}]}),
    )
    .await;
    let rb_id = rb["id"].as_str().unwrap();

    // an empty runbook cannot be declared
    let (_, empty) = create(&app, &a, "runbooks", json!({"name": "E"})).await;
    let (s, _) = app
        .send(
            "POST",
            &format!("/dr/services/{a}/runs"),
            Some(json!({"runbookId": empty["id"]})),
        )
        .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);

    let (s, run) = app
        .send(
            "POST",
            &format!("/dr/services/{a}/runs"),
            Some(json!({"runbookId": rb_id})),
        )
        .await;
    assert_eq!(s, StatusCode::CREATED, "{run}");
    let run_id = run["id"].as_str().unwrap().to_owned();
    let step1 = run["steps"][0]["id"].as_str().unwrap().to_owned();
    let step2 = run["steps"][1]["id"].as_str().unwrap().to_owned();
    assert_eq!(run["steps"][0]["state"], "pending");

    // editing the runbook later does not touch the run
    app.send(
        "PUT",
        &format!("/dr/services/{a}/runbooks/{rb_id}"),
        Some(json!({"name": "R2", "steps": [{"title": "changed"}]})),
    )
    .await;
    let (_, again) = app
        .send("GET", &format!("/dr/services/{a}/runs/{run_id}"), None)
        .await;
    assert_eq!(again["steps"].as_array().unwrap().len(), 2);
    assert_eq!(again["runbookName"], "R");

    let t = |step: &str| format!("/dr/services/{a}/runs/{run_id}/steps/{step}/transition");
    // pending -> done is not allowed
    let (s, _) = app
        .send_if_match("POST", &t(&step1), 1, json!({"state": "done"}))
        .await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, r) = app
        .send_if_match("POST", &t(&step1), 1, json!({"state": "in_progress"}))
        .await;
    assert_eq!(s, StatusCode::OK, "{r}");
    assert_eq!(r["version"], 2);
    // stale version loses
    let (s, _) = app
        .send_if_match("POST", &t(&step1), 1, json!({"state": "done"}))
        .await;
    assert_eq!(s, StatusCode::PRECONDITION_FAILED);
    let (s, _) = app
        .send_if_match("POST", &t(&step1), 2, json!({"state": "done"}))
        .await;
    assert_eq!(s, StatusCode::OK);
    // skipping needs a note
    let (s, _) = app
        .send_if_match("POST", &t(&step2), 3, json!({"state": "skipped"}))
        .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, _) = app
        .send_if_match(
            "POST",
            &t(&step2),
            3,
            json!({"state": "skipped", "note": "not needed"}),
        )
        .await;
    assert_eq!(s, StatusCode::OK);

    let close = format!("/dr/services/{a}/runs/{run_id}/close");
    let (s, c) = app
        .send_if_match(
            "POST",
            &close,
            4,
            json!({"lessonsLearned": "Practice more"}),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{c}");
    assert_eq!(c["outcome"], "completed");
    assert_eq!(c["status"], "closed");
    let (s, _) = app.send_if_match("POST", &close, 5, json!({})).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (s, _) = app
        .send_if_match("POST", &t(&step2), 5, json!({"state": "in_progress"}))
        .await;
    assert_eq!(s, StatusCode::CONFLICT);

    // another service cannot see or move the run
    let b = create_service(&app, "B").await;
    let (s, _) = app
        .send("GET", &format!("/dr/services/{b}/runs/{run_id}"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "POST",
            &format!("/dr/services/{b}/runs"),
            Some(json!({"runbookId": rb_id})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (_, log) = app
        .send("GET", &format!("/dr/services/{a}/audit"), None)
        .await;
    let actions: Vec<_> = log
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["action"].as_str().unwrap())
        .collect();
    assert!(actions.contains(&"declare") && actions.contains(&"close"));
}

#[tokio::test]
async fn readiness_and_cockpit() {
    let app = common::app().await;
    let a = create_service(&app, "A").await;
    let (_, base) = app
        .send("GET", &format!("/dr/services/{a}/readiness"), None)
        .await;
    assert_eq!(base["score"], 20 + 10); // objectives + overdue-free actions
    let (_, d) = create(
        &app,
        &a,
        "disruptions",
        json!({"name": "d", "category": "other", "decision": "dr_required"}),
    )
    .await;
    create(
        &app,
        &a,
        "runbooks",
        json!({"name": "r", "status": "approved", "disruptionId": d["id"]}),
    )
    .await;
    let (_, r) = app
        .send("GET", &format!("/dr/services/{a}/readiness"), None)
        .await;
    assert_eq!(r["score"], 20 + 20 + 20 + 10);
    let codes: Vec<_> = r["gaps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|g| g["code"].as_str().unwrap())
        .collect();
    assert!(codes.contains(&"untested"));

    let (s, c) = app.send("GET", "/dr/cockpit", None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(c["services"].as_array().unwrap().len(), 1);
    assert_eq!(c["services"][0]["score"], r["score"]);
}

#[tokio::test]
async fn another_tenant_sees_nothing_and_changes_nothing() {
    let app = common::app().await;
    let mine = create_service(&app, "Mine").await;
    let theirs = foreign_service(&app).await;

    // the list and the cockpit show only my tenant
    let (_, list) = app.send("GET", "/dr/services", None).await;
    let ids: Vec<_> = list
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["id"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(ids, vec![mine.clone()]);
    let (_, c) = app.send("GET", "/dr/cockpit", None).await;
    assert_eq!(c["services"].as_array().unwrap().len(), 1);

    // every path form on their service answers 404
    for (m, p) in [
        ("GET", format!("/dr/services/{theirs}")),
        ("DELETE", format!("/dr/services/{theirs}")),
        ("GET", format!("/dr/services/{theirs}/readiness")),
        ("GET", format!("/dr/services/{theirs}/audit")),
        ("GET", format!("/dr/services/{theirs}/runs")),
        ("GET", format!("/dr/services/{theirs}/disruptions")),
    ] {
        let (s, _) = app.send(m, &p, None).await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{m} {p}");
    }
    let (s, _) = create(&app, &theirs, "elements", json!({"name": "x"})).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send_if_match(
            "PATCH",
            &format!("/dr/services/{theirs}"),
            1,
            json!({"name": "x"}),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    assert!(app
        .store
        .get_dr_service(theirs.parse().unwrap())
        .await
        .is_ok());

    // ids in a body: their disruption in my runbook / test, their runbook in my declare
    let theirs_id = theirs.parse().unwrap();
    let their_d = app.store
        .create_dr_item(theirs_id, tm_domain::dr::ItemKind::Disruption, &json!({"name": "d", "category": "other", "likelihood": 2, "impact": 2, "decision": "undecided", "description": ""}))
        .await.unwrap();
    let their_rb = app.store
        .create_dr_item(theirs_id, tm_domain::dr::ItemKind::Runbook, &json!({"name": "r", "status": "draft", "steps": [{"id": uuid::Uuid::new_v4(), "title": "s", "phase": "recovery", "instructions": "", "ownerRole": "", "expectedResult": ""}]}))
        .await.unwrap();
    let (s, b) = create(
        &app,
        &mine,
        "runbooks",
        json!({"name": "r", "disruptionId": their_d.id}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    let (s, b) = create(
        &app,
        &mine,
        "tests",
        json!({"name": "t", "testType": "tabletop", "disruptionId": their_d.id}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    let (s, b) = app
        .send(
            "POST",
            &format!("/dr/services/{mine}/runs"),
            Some(json!({"runbookId": their_rb.id})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    // and an item of theirs through my service id
    let (s, _) = app
        .send(
            "GET",
            &format!("/dr/services/{mine}/disruptions/{}", their_d.id),
            None,
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // nothing of mine was created
    let (_, mine_rb) = app
        .send("GET", &format!("/dr/services/{mine}/runbooks"), None)
        .await;
    assert!(mine_rb.as_array().unwrap().is_empty());
}
