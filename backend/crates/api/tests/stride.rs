//! STRIDE as a method of the threat model and its per-element matrix (ADR 0049).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

struct Setup {
    project: uuid::Uuid,
    tm: Value,
    base: String,
    user: String,
    db: String,
    flow: String,
}

async fn setup(app: &common::App, method: Option<&str>) -> Setup {
    let t = common::tree(&app.store, "dev").await;
    let mut body = json!({"name": "TM"});
    if let Some(m) = method {
        body["method"] = json!(m);
    }
    let (st, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(body),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{tm}");
    let base = format!("/threat-models/{}", id(&tm));
    let mut ids = Vec::new();
    for (name, ty) in [("User", "human-user"), ("DB", "relational-database")] {
        let (_, c) = app
            .send(
                "POST",
                &format!("{base}/components"),
                Some(json!({"name": name, "type": ty})),
            )
            .await;
        ids.push(id(&c));
    }
    let (st, f) = app
        .send(
            "POST",
            &format!("{base}/flows"),
            Some(json!({"sourceId": ids[0], "targetId": ids[1], "relationship": "sends-data"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{f}");
    Setup {
        project: t.project,
        tm,
        base,
        user: ids[0].clone(),
        db: ids[1].clone(),
        flow: id(&f),
    }
}

#[tokio::test]
async fn the_method_defaults_to_tra_and_can_be_chosen_and_changed() {
    let app = common::app().await;
    let s = setup(&app, None).await;
    assert_eq!(s.tm["method"], "tra");
    let s2 = setup(&app, Some("stride")).await;
    assert_eq!(s2.tm["method"], "stride");

    // Switching keeps everything else and an absent method keeps the stored one.
    let (st, v) = app
        .send_if_match(
            "PUT",
            &s.base,
            s.tm["version"].as_i64().unwrap(),
            json!({"name": "TM", "method": "stride"}),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["method"], "stride");
    let (_, v) = app
        .send_if_match(
            "PUT",
            &s.base,
            v["version"].as_i64().unwrap(),
            json!({"name": "Renamed"}),
        )
        .await;
    assert_eq!(v["method"], "stride");
    assert_eq!(v["name"], "Renamed");

    let (st, v) = app
        .send_if_match(
            "PUT",
            &s.base,
            v["version"].as_i64().unwrap(),
            json!({"name": "TM", "method": "pasta"}),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{v}");
    let (st, _) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", s.project),
            Some(json!({"name": "x", "method": "nope"})),
        )
        .await;
    assert!(st == StatusCode::UNPROCESSABLE_ENTITY || st == StatusCode::CONFLICT);
}

#[tokio::test]
async fn a_stride_review_does_not_ask_for_ratings_or_treatment() {
    let app = common::app().await;
    for (method, expect_findings) in [("tra", true), ("stride", false)] {
        let s = setup(&app, Some(method)).await;
        let (st, t) = app
            .send(
                "POST",
                &format!("{}/threats", s.base),
                Some(
                    json!({"title": "Tampering with data", "category": "tampering",
                    "targets": [{"kind": "component", "id": s.db}]}),
                ),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{t}");
        let (_, summary) = app.send("GET", &format!("{}/summary", s.base), None).await;
        let codes: Vec<&str> = summary["completeness"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["code"].as_str().unwrap())
            .collect();
        assert_eq!(
            codes.contains(&"THREAT_NOT_RATED"),
            expect_findings,
            "{method}: {codes:?}"
        );
        assert_eq!(codes.contains(&"THREAT_NO_TREATMENT"), expect_findings);
    }
}

#[tokio::test]
async fn the_matrix_shows_what_is_considered_and_what_is_decided_not_to_apply() {
    let app = common::app().await;
    let s = setup(&app, Some("stride")).await;
    let m = format!("{}/stride-matrix", s.base);
    let (st, v) = app.send("GET", &m, None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    // User (external entity) 2 + DB (data store) 4 + flow 3.
    assert_eq!(
        (v["applicable"].as_u64(), v["considered"].as_u64()),
        (Some(9), Some(0))
    );
    let cell = |v: &Value, row: &str, category: &str| -> Value {
        v["rows"]
            .as_array()
            .unwrap()
            .iter()
            .find(|r| r["name"].as_str().unwrap().starts_with(row))
            .unwrap()["cells"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["category"] == category)
            .unwrap()
            .clone()
    };
    assert_eq!(cell(&v, "DB", "spoofing")["applicable"], false);

    // A threat marks the cell.
    let (_, t) = app
        .send(
            "POST",
            &format!("{}/threats", s.base),
            Some(json!({"title": "T", "category": "tampering",
                "targets": [{"kind": "component", "id": s.db}]})),
        )
        .await;
    let (_, v) = app.send("GET", &m, None).await;
    let c = cell(&v, "DB", "tampering");
    assert_eq!(c["state"], "open");
    assert_eq!(c["threatIds"], json!([id(&t)]));
    assert_eq!(v["considered"], 1);

    // A decision needs a reason, an element of this threat model and a real category.
    let na = format!("{m}/not-applicable");
    let body = |reason: &str| json!({"kind": "component", "targetId": s.user, "category": "repudiation", "reason": reason});
    assert_eq!(
        app.send("POST", &na, Some(body("  "))).await.0,
        StatusCode::UNPROCESSABLE_ENTITY
    );
    let (st, d) = app.send("POST", &na, Some(body("no accounts"))).await;
    assert_eq!(st, StatusCode::CREATED, "{d}");
    // The same cell again replaces the reason.
    let (st, d2) = app.send("POST", &na, Some(body("anonymous only"))).await;
    assert_eq!(st, StatusCode::CREATED);
    assert_eq!(id(&d), id(&d2));
    let (_, v) = app.send("GET", &m, None).await;
    let c = cell(&v, "User", "repudiation");
    assert_eq!(
        (c["state"].as_str(), c["reason"].as_str()),
        (Some("not-applicable"), Some("anonymous only"))
    );
    assert_eq!(v["considered"], 2);
    let (st, _) = app
        .send(
            "POST",
            &na,
            Some(json!({"kind": "flow", "targetId": s.flow, "category": "bogus", "reason": "x"})),
        )
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);

    // Removing the decision makes the cell open again.
    assert_eq!(
        app.send("DELETE", &format!("{na}/{}", id(&d)), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (_, v) = app.send("GET", &m, None).await;
    assert_eq!(cell(&v, "User", "repudiation")["state"], "not-considered");
}

/// AGENTS.md rule 10: the element arrives in the body; one of another threat model, or of
/// another tenant, is not found, and so is another tenant's matrix.
#[tokio::test]
async fn elements_of_another_threat_model_or_tenant_are_not_found() {
    let app = common::app().await;
    let mine = setup(&app, Some("stride")).await;
    let theirs = setup(&app, Some("stride")).await;
    let na = format!("{}/stride-matrix/not-applicable", mine.base);
    for (kind, target) in [("component", &theirs.db), ("flow", &theirs.flow)] {
        let (st, v) = app
            .send(
                "POST",
                &na,
                Some(json!({"kind": kind, "targetId": target, "category": "tampering", "reason": "x"})),
            )
            .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{kind}: {v}");
    }
    let pool = sqlx::PgPool::connect(&app.url).await.unwrap();
    sqlx::query("UPDATE projects SET tenant_id = 'someone-else' WHERE id = $1")
        .bind(theirs.project)
        .execute(&pool)
        .await
        .unwrap();
    assert_eq!(
        app.send("GET", &format!("{}/stride-matrix", theirs.base), None)
            .await
            .0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.send(
            "POST",
            &format!("{}/stride-matrix/not-applicable", theirs.base),
            Some(json!({"kind": "component", "targetId": theirs.db, "category": "tampering", "reason": "x"})),
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
}

/// ADR 0050: the walkthrough lists flows, its steps follow the decisions, and "considered" is
/// a cell state of its own that the matrix counts.
#[tokio::test]
async fn the_walkthrough_follows_the_decisions_and_questions_are_versioned() {
    let app = common::app().await;
    let s = setup(&app, Some("stride")).await;
    let w = format!("{}/stride-walkthrough", s.base);
    let (st, v) = app.send("GET", &w, None).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["questionsVersion"], 1);
    let flow = &v["flows"][0];
    assert_eq!(flow["id"], s.flow.as_str());
    assert_eq!(flow["name"], "User → DB");
    assert_eq!(flow["reviewed"], false);
    let cats: Vec<&str> = flow["steps"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["category"].as_str().unwrap())
        .collect();
    assert_eq!(
        cats,
        ["tampering", "information-disclosure", "denial-of-service"]
    );
    assert!(flow["steps"][0]["question"]
        .as_str()
        .unwrap()
        .ends_with('?'));

    let considered = format!("{}/stride-matrix/considered", s.base);
    for c in cats {
        let (st, d) = app
            .send(
                "POST",
                &considered,
                Some(json!({"kind": "flow", "targetId": s.flow, "category": c})),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{d}");
    }
    let (_, v) = app.send("GET", &w, None).await;
    assert_eq!(
        (v["reviewed"].as_u64(), v["flows"][0]["reviewed"].as_bool()),
        (Some(1), Some(true))
    );
    assert_eq!(v["flows"][0]["steps"][0]["state"], "considered");
    let (_, m) = app
        .send("GET", &format!("{}/stride-matrix", s.base), None)
        .await;
    assert_eq!(m["considered"], 3);

    // A decision of the walkthrough can be taken back, and a note is kept.
    let decision = v["flows"][0]["steps"][0]["decisionId"].as_str().unwrap();
    assert_eq!(
        app.send("DELETE", &format!("{considered}/{decision}"), None)
            .await
            .0,
        StatusCode::NO_CONTENT
    );
    let (_, v) = app.send("GET", &w, None).await;
    assert_eq!(v["flows"][0]["reviewed"], false);

    // A foreign element is not found (AGENTS.md rule 10).
    let other = setup(&app, Some("stride")).await;
    let (st, _) = app
        .send(
            "POST",
            &considered,
            Some(json!({"kind": "flow", "targetId": other.flow, "category": "tampering"})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

/// ADR 0050: priority is set by hand, and the table filters, sorts and groups by it. A STRIDE
/// review does not raise the flags that judge ratings; a TRA model still does.
#[tokio::test]
async fn priority_filters_sorts_and_groups_and_stride_drops_the_rating_flags() {
    let app = common::app().await;
    let s = setup(&app, Some("stride")).await;
    let make = |title: &str, priority: Option<&str>| {
        let mut b = json!({"title": title, "category": "tampering", "status": "open",
            "targets": [{"kind": "component", "id": s.db}]});
        if let Some(p) = priority {
            b["priority"] = json!(p);
        }
        b
    };
    let threats = format!("{}/threats", s.base);
    for (t, p) in [("A", Some("low")), ("B", Some("high")), ("C", None)] {
        let (st, v) = app.send("POST", &threats, Some(make(t, p))).await;
        assert_eq!(st, StatusCode::CREATED, "{v}");
        assert_eq!(v["priority"].as_str(), p);
    }
    let (st, _) = app
        .send("POST", &threats, Some(make("D", Some("urgent"))))
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    let titles = |v: &Value| -> Vec<String> {
        v["items"]
            .as_array()
            .unwrap()
            .iter()
            .map(|t| t["title"].as_str().unwrap().to_owned())
            .collect()
    };
    let (_, v) = app
        .send("GET", &format!("{threats}?sort=priority:asc"), None)
        .await;
    assert_eq!(titles(&v), ["B", "A", "C"], "{v}");
    let (_, v) = app
        .send(
            "GET",
            &format!("{threats}?priority=high,low&sort=title:asc"),
            None,
        )
        .await;
    assert_eq!(titles(&v), ["A", "B"]);
    let (_, g) = app
        .send("GET", &format!("{threats}/groups?by=priority"), None)
        .await;
    let keys: Vec<&str> = g["groups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| x["key"].as_str().unwrap())
        .collect();
    assert_eq!(keys, ["high", "low", "none"], "{g}");

    // The flags: a threat with a mitigation claim but no control still says no-control, and a
    // STRIDE review never says unsupported-reduction.
    let (_, v) = app
        .send("GET", &format!("{threats}?sort=title:asc"), None)
        .await;
    for t in v["items"].as_array().unwrap() {
        let flags = t["flags"].as_array().unwrap();
        assert!(flags.iter().any(|f| f == "no-control"), "{t}");
        assert!(!flags.iter().any(|f| f == "unsupported-reduction"));
    }
}
