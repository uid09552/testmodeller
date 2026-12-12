//! Disaster recovery API (ADR 0032): CRUD, rules, run state machine, readiness and tenancy.
//! Dev mode runs as tenant `dev`; "someone-else" is created through storage.

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};
use tm_domain::dr::{Criticality, ProfileInput};

/// A project is an IT service (ADR 0033); this makes one with objectives.
async fn create_service(app: &common::App, name: &str) -> String {
    let (status, body) = app
        .send("POST", "/projects", Some(json!({ "name": name })))
        .await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    let id = body["id"].as_str().unwrap().to_owned();
    // A project has a plan only when one is created (ADR 0044).
    let (status, body) = app.send("POST", &format!("/projects/{id}/dr"), None).await;
    assert_eq!(status, StatusCode::CREATED, "{body}");
    assert_eq!(body["version"], 1);
    let (status, body) = app
        .send_if_match(
            "PATCH",
            &format!("/projects/{id}/dr"),
            1,
            json!({ "rtoMinutes": 60, "rpoMinutes": 15, "mtpdMinutes": 240 }),
        )
        .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    id
}

async fn create(app: &common::App, service: &str, kind: &str, body: Value) -> (StatusCode, Value) {
    app.send(
        "POST",
        &format!("/projects/{service}/dr/{kind}"),
        Some(body),
    )
    .await
}

async fn foreign_service(app: &common::App) -> String {
    let project = app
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
        .unwrap();
    let profile = ProfileInput {
        owner: String::new(),
        criticality: Criticality::Tier1,
        mtpd_minutes: None,
        rto_minutes: Some(10),
        rpo_minutes: Some(10),
    };
    app.store
        .create_dr_plan(project.audit.id, None)
        .await
        .unwrap();
    app.store
        .update_dr_service(project.audit.id, &profile, 1)
        .await
        .unwrap();
    project.audit.id.to_string()
}

#[tokio::test]
async fn service_profile_and_objective_rules() {
    let app = common::app().await;
    let id = create_service(&app, "ERP").await;

    let (s, body) = app.send("GET", &format!("/projects/{id}/dr"), None).await;
    assert_eq!(s, StatusCode::OK);
    assert_eq!(body["name"], "ERP", "the name is the project's");
    assert_eq!(body["version"], 2);

    // a project without a plan has no disaster recovery: reading, writing and adding items are 404 (ADR 0044)
    let (_, bare) = app
        .send("POST", "/projects", Some(json!({"name": "Bare"})))
        .await;
    let bare = bare["id"].as_str().unwrap().to_owned();
    let (s, _) = app.send("GET", &format!("/projects/{bare}/dr"), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send_if_match(
            "PATCH",
            &format!("/projects/{bare}/dr"),
            1,
            json!({"rtoMinutes": 5}),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "writing never creates a plan");
    let (s, _) = create(&app, &bare, "elements", json!({"name": "db"})).await;
    assert_eq!(s, StatusCode::NOT_FOUND, "an item never creates a plan");
    let (s, _) = app
        .send("GET", &format!("/projects/{bare}/dr/elements"), None)
        .await;
    assert_eq!(
        s,
        StatusCode::NOT_FOUND,
        "listing items of a project without a plan is 404"
    );
    // creating is explicit, once, at the defaults
    let (s, b) = app
        .send("POST", &format!("/projects/{bare}/dr"), None)
        .await;
    assert_eq!(
        (s, b["criticality"].as_str(), b["version"].as_i64()),
        (StatusCode::CREATED, Some("tier3"), Some(1))
    );
    let (s, _) = app
        .send("POST", &format!("/projects/{bare}/dr"), None)
        .await;
    assert_eq!(s, StatusCode::CONFLICT);
    // deleting removes the plan and everything in it; the project stays
    let (s, _) = create(&app, &bare, "elements", json!({"name": "db"})).await;
    assert_eq!(s, StatusCode::CREATED);
    let (s, _) = app
        .send("DELETE", &format!("/projects/{bare}/dr"), None)
        .await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app.send("GET", &format!("/projects/{bare}/dr"), None).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send("DELETE", &format!("/projects/{bare}/dr"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app.send("GET", &format!("/projects/{bare}"), None).await;
    assert_eq!(s, StatusCode::OK, "the project is still there");
    let (s, b) = app
        .send("GET", &format!("/projects/{bare}/dr/audit"), None)
        .await;
    assert_eq!(s, StatusCode::OK);
    let actions: Vec<&str> = b
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|e| e["action"].as_str())
        .collect();
    assert!(
        actions.contains(&"create") && actions.contains(&"delete"),
        "{actions:?}"
    );

    // name and description are the project's: not accepted here; RTO above MTPD; unknown field
    for bad in [
        json!({"name": "x"}),
        json!({"rtoMinutes": 500, "mtpdMinutes": 60}),
        json!({"tenantId": "other"}),
    ] {
        let (s, b) = app
            .send_if_match("PATCH", &format!("/projects/{id}/dr"), 2, bad)
            .await;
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
            &format!("/projects/{id}/dr"),
            2,
            json!({"rtoMinutes": 30, "rpoMinutes": 15}),
        )
        .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{b}");
    let (s, b) = app
        .send_if_match(
            "PATCH",
            &format!("/projects/{id}/dr"),
            2,
            json!({"owner": "Team", "rtoMinutes": 60, "rpoMinutes": 15}),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{b}");
    assert_eq!(
        (b["version"].as_i64(), b["owner"].as_str()),
        (Some(3), Some("Team"))
    );
    // stale version
    let (s, _) = app
        .send_if_match(
            "PATCH",
            &format!("/projects/{id}/dr"),
            2,
            json!({"owner": "again"}),
        )
        .await;
    assert_eq!(s, StatusCode::PRECONDITION_FAILED);

    // deleting the project takes the plan with it; the audit trail survives
    let (s, _) = app.send("DELETE", &format!("/projects/{id}"), None).await;
    assert_eq!(s, StatusCode::NO_CONTENT);
    let (s, _) = app
        .send("GET", &format!("/projects/{id}/dr/elements"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let rows = app
        .store
        .list_dr_audit("dev", id.parse().unwrap())
        .await
        .unwrap();
    assert!(rows.iter().any(|r| r.action == "update"));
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
            &format!("/projects/{a}/dr/runs/{did}"),
            Some(json!({})),
        )
        .await;
    assert!(s.is_client_error());

    // an item of service A is not reachable through service B
    let (s, _) = app
        .send("GET", &format!("/projects/{b}/dr/disruptions/{did}"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "DELETE",
            &format!("/projects/{b}/dr/disruptions/{did}"),
            None,
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "PUT",
            &format!("/projects/{b}/dr/disruptions/{did}"),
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
        .send("GET", &format!("/projects/{a}/dr/runbooks"), None)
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
            &format!("/projects/{a}/dr/runs"),
            Some(json!({"runbookId": empty["id"]})),
        )
        .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);

    let (s, run) = app
        .send(
            "POST",
            &format!("/projects/{a}/dr/runs"),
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
        &format!("/projects/{a}/dr/runbooks/{rb_id}"),
        Some(json!({"name": "R2", "steps": [{"title": "changed"}]})),
    )
    .await;
    let (_, again) = app
        .send("GET", &format!("/projects/{a}/dr/runs/{run_id}"), None)
        .await;
    assert_eq!(again["steps"].as_array().unwrap().len(), 2);
    assert_eq!(again["runbookName"], "R");

    let t = |step: &str| format!("/projects/{a}/dr/runs/{run_id}/steps/{step}/transition");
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

    let close = format!("/projects/{a}/dr/runs/{run_id}/close");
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
        .send("GET", &format!("/projects/{b}/dr/runs/{run_id}"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send(
            "POST",
            &format!("/projects/{b}/dr/runs"),
            Some(json!({"runbookId": rb_id})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (_, log) = app
        .send("GET", &format!("/projects/{a}/dr/audit"), None)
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
        .send("GET", &format!("/projects/{a}/dr/readiness"), None)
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
        .send("GET", &format!("/projects/{a}/dr/readiness"), None)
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
    let (_, c) = app.send("GET", "/dr/cockpit", None).await;
    let ids: Vec<_> = c["services"]
        .as_array()
        .unwrap()
        .iter()
        .map(|s| s["serviceId"].as_str().unwrap().to_owned())
        .collect();
    assert_eq!(ids, vec![mine.clone()]);
    let (_, c) = app.send("GET", "/dr/cockpit", None).await;
    assert_eq!(c["services"].as_array().unwrap().len(), 1);

    // every path form on their service answers 404
    for (m, p) in [
        ("GET", format!("/projects/{theirs}/dr")),
        ("DELETE", format!("/projects/{theirs}")),
        ("GET", format!("/projects/{theirs}/dr/readiness")),
        ("GET", format!("/projects/{theirs}/dr/audit")),
        ("GET", format!("/projects/{theirs}/dr/runs")),
        ("GET", format!("/projects/{theirs}/dr/disruptions")),
    ] {
        let (s, _) = app.send(m, &p, None).await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{m} {p}");
    }
    let (s, _) = create(&app, &theirs, "elements", json!({"name": "x"})).await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = app
        .send_if_match(
            "PATCH",
            &format!("/projects/{theirs}/dr"),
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
            &format!("/projects/{mine}/dr/runs"),
            Some(json!({"runbookId": their_rb.id})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    // and an item of theirs through my service id
    let (s, _) = app
        .send(
            "GET",
            &format!("/projects/{mine}/dr/disruptions/{}", their_d.id),
            None,
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    // nothing of mine was created
    let (_, mine_rb) = app
        .send("GET", &format!("/projects/{mine}/dr/runbooks"), None)
        .await;
    assert!(mine_rb.as_array().unwrap().is_empty());
}

// ---- round 2: more kinds, analyses, handbook, plan versions --------------------------------------

#[tokio::test]
async fn creating_and_deleting_a_plan_respects_tenants_and_the_cockpit_lists_plans_only() {
    let app = common::app().await;
    let mine = create_service(&app, "Mine").await;
    let (_, bare) = app
        .send("POST", "/projects", Some(json!({"name": "Without plan"})))
        .await;
    let bare = bare["id"].as_str().unwrap().to_owned();

    // the cockpit has the project with a plan and not the one without
    let (s, c) = app.send("GET", "/dr/cockpit", None).await;
    assert_eq!(s, StatusCode::OK);
    let ids: Vec<&str> = c["services"]
        .as_array()
        .unwrap()
        .iter()
        .filter_map(|r| r["serviceId"].as_str())
        .collect();
    assert!(ids.contains(&mine.as_str()), "{ids:?}");
    assert!(!ids.contains(&bare.as_str()), "{ids:?}");

    // another tenant's project: neither a plan can be created nor deleted through this tenant
    let theirs = app
        .store
        .create_project(
            "someone-else",
            tm_storage::NamedFields {
                name: "Their project".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    let (s, _) = app
        .send("POST", &format!("/projects/{theirs}/dr"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    assert!(
        app.store.get_dr_service(theirs).await.is_err(),
        "no plan was created for the other tenant's project"
    );
    let foreign = foreign_service(&app).await;
    let (s, _) = app
        .send("DELETE", &format!("/projects/{foreign}/dr"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    assert!(
        app.store
            .get_dr_service(foreign.parse().unwrap())
            .await
            .is_ok(),
        "the other tenant's plan is still there"
    );
}

#[tokio::test]
async fn new_kinds_are_validated() {
    let app = common::app().await;
    let a = create_service(&app, "A").await;
    let (_, db) = create(&app, &a, "elements", json!({"name": "db"})).await;
    let (_, web) = create(&app, &a, "elements", json!({"name": "web"})).await;
    let (db, web) = (
        db["id"].as_str().unwrap().to_owned(),
        web["id"].as_str().unwrap().to_owned(),
    );

    // dependency: exactly one target, not itself, element of this service
    for bad in [
        json!({"elementId": web, "kind": "element"}),
        json!({"elementId": web, "kind": "element", "targetElementId": db, "targetName": "x"}),
        json!({"elementId": web, "kind": "element", "targetElementId": web}),
    ] {
        let (s, b) = create(&app, &a, "dependencies", bad).await;
        assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY, "{b}");
    }
    let (s, b) = create(
        &app,
        &a,
        "dependencies",
        json!({"elementId": web, "kind": "element", "targetElementId": db}),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{b}");
    let (s, _) = create(
        &app,
        &a,
        "dependencies",
        json!({"elementId": web, "kind": "element", "targetElementId": uuid::Uuid::new_v4()}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND);

    let (s, _) = create(&app, &a, "business-impacts", json!({"processName": "Checkout", "category": "financial", "timeWindow": "4h", "rating": 5})).await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, b) = create(&app, &a, "business-impacts", json!({"processName": "Checkout", "category": "financial", "timeWindow": "4h", "rating": 3})).await;
    assert_eq!(s, StatusCode::CREATED, "{b}");
    let (s, _) = create(
        &app,
        &a,
        "roles",
        json!({"roleName": "DBA", "escalationLevel": 9}),
    )
    .await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, _) = create(
        &app,
        &a,
        "roles",
        json!({"roleName": "DBA", "person": "Sam", "deputy": "Alex"}),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let (s, _) = create(&app, &a, "communication-rules", json!({"trigger": "declaration", "audience": "staff", "channel": "chat", "intervalMinutes": 0})).await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, _) = create(
        &app,
        &a,
        "communication-rules",
        json!({"trigger": "declaration", "audience": "staff", "channel": "chat"}),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED);
    let (s, b) = create(
        &app,
        &a,
        "strategies",
        json!({"name": "Restore", "strategyType": "backup_restore", "estimatedRtoMinutes": 90}),
    )
    .await;
    assert_eq!(s, StatusCode::CREATED, "{b}");
    // plan versions are only made by approving (the gate says no without an approved runbook),
    // and their content cannot be supplied
    let (s, _) = create(&app, &a, "plan-versions", json!({"markdown": "forged"})).await;
    assert_eq!(s, StatusCode::CONFLICT);
    let (_, list) = app
        .send("GET", &format!("/projects/{a}/dr/plan-versions"), None)
        .await;
    assert!(list.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn analyses_handbook_and_plan_versions() {
    let app = common::app().await;
    let a = create_service(&app, "ERP").await;
    let (_, db) = create(
        &app,
        &a,
        "elements",
        json!({"name": "db", "rtoMinutes": 30}),
    )
    .await;
    let (_, web) = create(
        &app,
        &a,
        "elements",
        json!({"name": "web", "rtoMinutes": 45}),
    )
    .await;
    create(
        &app,
        &a,
        "dependencies",
        json!({"elementId": web["id"], "kind": "element", "targetElementId": db["id"]}),
    )
    .await;
    create(&app, &a, "dependencies", json!({"elementId": web["id"], "kind": "external_service", "targetName": "Mail relay", "criticality": "critical"})).await;
    let (_, d) = create(
        &app,
        &a,
        "disruptions",
        json!({"name": "Ransomware", "category": "cyber_attack", "decision": "dr_required"}),
    )
    .await;
    create(&app, &a, "strategies", json!({"name": "Restore", "strategyType": "backup_restore", "disruptionIds": [d["id"]], "estimatedRtoMinutes": 90, "estimatedRpoMinutes": 5})).await;

    let (s, an) = app
        .send(
            "GET",
            &format!("/projects/{a}/dr/dependency-analysis"),
            None,
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{an}");
    assert_eq!(an["restoreOrder"], json!([db["id"], web["id"]]));
    assert_eq!(an["singlePointsOfFailure"][0]["target"], "Mail relay");

    let (_, chk) = app
        .send("GET", &format!("/projects/{a}/dr/strategy-check"), None)
        .await;
    assert_eq!(chk[0]["status"], "gap"); // 90 > service RTO 60

    let (_, comp) = app
        .send("GET", &format!("/projects/{a}/dr/compliance"), None)
        .await;
    assert_eq!(comp.as_array().unwrap().len(), 21);

    let (_, sug) = app
        .send(
            "GET",
            &format!("/projects/{a}/dr/disruption-suggestions"),
            None,
        )
        .await;
    assert!(!sug
        .as_array()
        .unwrap()
        .iter()
        .any(|t| t["name"] == "Ransomware"));
    let (s, cat) = app.send("GET", "/dr/catalog", None).await;
    assert_eq!(s, StatusCode::OK);
    assert!(cat.as_array().unwrap().len() > 10);

    let (s, md) = app.get_text(&format!("/projects/{a}/dr/handbook")).await;
    assert_eq!(s, StatusCode::OK);
    assert!(md.contains("# Disaster recovery plan: ERP") && md.contains("Restore order: db → web"));

    // the gate: no approved runbook yet
    let (s, b) = app
        .send(
            "POST",
            &format!("/projects/{a}/dr/plan-versions"),
            Some(json!({})),
        )
        .await;
    assert_eq!(s, StatusCode::CONFLICT, "{b}");
    create(&app, &a, "runbooks", json!({"name": "R", "status": "approved", "disruptionId": d["id"], "steps": [{"title": "go"}]})).await;
    let (s, v1) = app
        .send(
            "POST",
            &format!("/projects/{a}/dr/plan-versions"),
            Some(json!({})),
        )
        .await;
    assert_eq!(s, StatusCode::CREATED, "{v1}");
    assert_eq!(v1["version"], 1);
    let (_, v2) = app
        .send(
            "POST",
            &format!("/projects/{a}/dr/plan-versions"),
            Some(json!({})),
        )
        .await;
    assert_eq!(v2["version"], 2);
    let (_, list) = app
        .send("GET", &format!("/projects/{a}/dr/plan-versions"), None)
        .await;
    assert_eq!(list.as_array().unwrap().len(), 2);
    assert!(list[0].get("markdown").is_none());
    let (_, one) = app
        .send(
            "GET",
            &format!(
                "/projects/{a}/dr/plan-versions/{}",
                v1["id"].as_str().unwrap()
            ),
            None,
        )
        .await;
    assert!(one["markdown"].as_str().unwrap().contains("Ransomware"));
}

#[tokio::test]
async fn new_kinds_and_analyses_respect_tenants() {
    let app = common::app().await;
    let mine = create_service(&app, "Mine").await;
    let theirs = foreign_service(&app).await;
    let theirs_id = theirs.parse().unwrap();
    let their_el = app
        .store
        .create_dr_item(
            theirs_id,
            tm_domain::dr::ItemKind::Element,
            &json!({"name": "e", "description": ""}),
        )
        .await
        .unwrap();
    let their_d = app.store
        .create_dr_item(theirs_id, tm_domain::dr::ItemKind::Disruption, &json!({"name": "d", "category": "other", "likelihood": 2, "impact": 2, "decision": "undecided", "description": ""}))
        .await.unwrap();
    let (_, mine_el) = create(&app, &mine, "elements", json!({"name": "mine"})).await;

    // their element in my dependency (both sides), their disruption and element in my strategy
    let (s, b) = create(
        &app,
        &mine,
        "dependencies",
        json!({"elementId": their_el.id, "kind": "element", "targetName": "x"}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    let (s, b) = create(
        &app,
        &mine,
        "dependencies",
        json!({"elementId": mine_el["id"], "kind": "element", "targetElementId": their_el.id}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    let (s, b) = create(
        &app,
        &mine,
        "strategies",
        json!({"name": "s", "strategyType": "replication", "disruptionIds": [their_d.id]}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");
    let (s, b) = create(
        &app,
        &mine,
        "strategies",
        json!({"name": "s", "strategyType": "replication", "elementId": their_el.id}),
    )
    .await;
    assert_eq!(s, StatusCode::NOT_FOUND, "{b}");

    for p in [
        "dependency-analysis",
        "strategy-check",
        "compliance",
        "disruption-suggestions",
        "handbook",
        "plan-versions",
    ] {
        let (s, _) = app
            .send("GET", &format!("/projects/{theirs}/dr/{p}"), None)
            .await;
        assert_eq!(s, StatusCode::NOT_FOUND, "{p}");
    }
    let (s, _) = app
        .send(
            "POST",
            &format!("/projects/{theirs}/dr/plan-versions"),
            Some(json!({})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (_, strategies) = app
        .send("GET", &format!("/projects/{mine}/dr/strategies"), None)
        .await;
    assert!(strategies.as_array().unwrap().is_empty());
}

#[tokio::test]
async fn diagram_layout_is_one_validated_document_per_service() {
    let app = common::app().await;
    let a = create_service(&app, "A").await;
    let b = create_service(&app, "B").await;
    let layout = json!({"positions": {"x": {"x": 10, "y": 20}}});
    let (s, first) = create(&app, &a, "diagram", layout.clone()).await;
    assert_eq!(s, StatusCode::CREATED, "{first}");
    // a second one is refused: replace the first
    let (s, _) = create(&app, &a, "diagram", layout.clone()).await;
    assert_eq!(s, StatusCode::UNPROCESSABLE_ENTITY);
    let (s, _) = create(
        &app,
        &a,
        "diagram",
        json!({"positions": {"x": {"x": -5, "y": 0}}}),
    )
    .await;
    assert!(s.is_client_error());
    let id = first["id"].as_str().unwrap();
    let (s, moved) = app
        .send(
            "PUT",
            &format!("/projects/{a}/dr/diagram/{id}"),
            Some(json!({"positions": {"x": {"x": 50, "y": 60}}})),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{moved}");
    assert_eq!(moved["data"]["positions"]["x"]["x"], 50);
    // the other service has its own, and cannot reach this one
    let (s, _) = app
        .send("GET", &format!("/projects/{b}/dr/diagram/{id}"), None)
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    let (s, _) = create(&app, &b, "diagram", layout).await;
    assert_eq!(s, StatusCode::CREATED);
}

// ---- AI assistant ----------------------------------------------------------------------------------

use common::Stub;

async fn configure_ai(app: &common::App, stub: &Stub) {
    let (s, v) = app
        .send(
            "PUT",
            "/settings/ai",
            Some(json!({"provider": "openai-compatible", "baseUrl": stub.base, "model": "fake-model", "apiKey": "sk-secret-key-123"})),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{v}");
}

#[tokio::test]
async fn the_assistant_drafts_without_storing_and_follows_the_rules() {
    let app = common::app().await;
    let a = create_service(&app, "ERP").await;
    let path = format!("/projects/{a}/dr/assistant");

    // no provider yet
    let (s, _) = app
        .send("POST", &path, Some(json!({"stage": "disruptions"})))
        .await;
    assert_eq!(s, StatusCode::SERVICE_UNAVAILABLE);

    let stub = Stub::start().await;
    configure_ai(&app, &stub).await;

    // bad requests
    for bad in [
        json!({"stage": "service", "kind": "disruptions"}),
        json!({"stage": "nonsense"}),
        json!({"stage": "disruptions", "kind": "runbooks"}),
        json!({"stage": "disruptions", "count": 99}),
        json!({"stage": "disruptions", "extra": 1}),
        json!({"stage": "disruptions", "prompt": "x".repeat(2001)}),
    ] {
        let (s, b) = app.send("POST", &path, Some(bad)).await;
        assert!(s.is_client_error(), "{s} {b}");
    }

    create(
        &app,
        &a,
        "disruptions",
        json!({"name": "Power outage", "category": "power_outage"}),
    )
    .await;
    stub.answer(
        json!({"proposals": [{"rationale": "likely for ERP", "payload": {
        "name": "Ransomware", "category": "cyber_attack", "likelihood": 3, "impact": 4}}]}),
    );
    let (s, v) = app
        .send(
            "POST",
            &path,
            Some(json!({"stage": "disruptions", "prompt": "focus on the database"})),
        )
        .await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["proposals"][0]["kind"], "disruptions");
    assert_eq!(v["proposals"][0]["data"]["name"], "Ransomware");
    assert_eq!(v["proposals"][0]["data"]["decision"], "undecided");
    assert_eq!(v["model"], "fake-model");

    // the IT service stage proposes objectives, which the profile PATCH would apply
    stub.answer(
        json!({"proposals": [{"rationale": "4 h is the first high rating", "payload": {
        "criticality": "tier1", "mtpdMinutes": 240, "rtoMinutes": 120, "rpoMinutes": 15}}]}),
    );
    let (s, v) = app
        .send("POST", &path, Some(json!({"stage": "service"})))
        .await;
    assert_eq!(s, StatusCode::OK, "{v}");
    assert_eq!(v["proposals"][0]["kind"], "profile");
    assert_eq!(v["proposals"][0]["data"]["rtoMinutes"], 120);
    let (_, svc) = app.send("GET", &format!("/projects/{a}/dr"), None).await;
    assert_eq!(
        svc["rtoMinutes"], 60,
        "the profile is unchanged until the owner accepts"
    );

    // the prompt carried the standards and the plan, and no secrets
    let sent = stub.requests().join(" ");
    assert!(sent.contains("NIST SP 800-34") && sent.contains("BSI-Standard 200-4"));
    assert!(sent.contains("Power outage") && sent.contains("focus on the database"));
    assert!(!sent.contains("sk-secret-key-123"));

    // nothing was stored; only the existing disruption is there
    let (_, list) = app
        .send("GET", &format!("/projects/{a}/dr/disruptions"), None)
        .await;
    assert_eq!(list.as_array().unwrap().len(), 1);

    // an answer that decides is retried once, then refused with the reason
    for _ in 0..2 {
        stub.answer(json!({"proposals": [{"payload": {"name": "x", "category": "other", "decision": "accepted"}}]}));
    }
    let (s, v) = app
        .send("POST", &path, Some(json!({"stage": "disruptions"})))
        .await;
    assert_eq!(s, StatusCode::BAD_GATEWAY, "{v}");
    assert!(v["detail"].as_str().unwrap().contains("decision"));
}

#[tokio::test]
async fn the_assistant_is_not_reachable_across_tenants() {
    let app = common::app().await;
    let theirs = foreign_service(&app).await;
    let stub = Stub::start().await;
    configure_ai(&app, &stub).await;
    stub.answer(json!({"proposals": [{"payload": {"name": "x", "category": "other"}}]}));
    let (s, _) = app
        .send(
            "POST",
            &format!("/projects/{theirs}/dr/assistant"),
            Some(json!({"stage": "disruptions"})),
        )
        .await;
    assert_eq!(s, StatusCode::NOT_FOUND);
    assert!(
        stub.requests().is_empty(),
        "nothing of theirs was sent to the provider"
    );
}
