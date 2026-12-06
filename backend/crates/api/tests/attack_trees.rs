//! Attack trees: goals and steps, read-only (ADR 0061).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn setup(app: &common::App) -> (String, String) {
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
            Some(json!({"name": "API", "type": "api", "internetFacing": true, "assetIds": []})),
        )
        .await;
    (base, id(&c))
}

async fn threat(
    app: &common::App,
    base: &str,
    comp: &str,
    title: &str,
    extra: Value,
) -> (StatusCode, Value) {
    let mut body = json!({"title": title, "category": "spoofing", "targets": [{"kind": "component", "id": comp}], "status": "open"});
    for (k, v) in extra.as_object().unwrap() {
        body[k] = v.clone();
    }
    app.send("POST", &format!("{base}/threats"), Some(body))
        .await
}

#[tokio::test]
async fn steps_roll_up_for_display_and_ratings_stay_as_set() {
    let app = common::app().await;
    let (base, comp) = setup(&app).await;
    let (_, goal) = threat(
        &app,
        &base,
        &comp,
        "Steal data",
        json!({"childOperator": "and", "current": {"likelihood": 1, "impact": 5}}),
    )
    .await;
    let g = id(&goal);
    let (st, a) = threat(
        &app,
        &base,
        &comp,
        "Get a token",
        json!({"parentId": g, "current": {"likelihood": 4, "impact": 3}}),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{a}");
    threat(
        &app,
        &base,
        &comp,
        "Call the export",
        json!({"parentId": g, "current": {"likelihood": 2, "impact": 3}}),
    )
    .await;
    threat(&app, &base, &comp, "Unrelated", json!({})).await;

    let (st, t) = app.send("GET", &format!("{base}/attack-trees"), None).await;
    assert_eq!(st, StatusCode::OK, "{t}");
    assert_eq!(t["standalone"], 1);
    let tree = &t["trees"][0];
    assert_eq!(tree["title"], "Steal data");
    assert_eq!(tree["operator"], "and");
    assert_eq!(tree["children"].as_array().unwrap().len(), 2);
    // All steps are needed: the hardest one (2) limits the goal. The goal's own rating is untouched.
    assert_eq!(tree["rolledUpLikelihood"], 2);
    assert_eq!(tree["likelihood"], 1);
    assert_eq!(tree["partial"], false);

    // The parent is returned on the threat.
    let (_, th) = app
        .send("GET", &format!("{base}/threats/{}", id(&a)), None)
        .await;
    assert_eq!(th["parentId"], g);
    assert_eq!(th["childOperator"], "or");
}

#[tokio::test]
async fn a_parent_must_be_in_this_model_and_may_not_make_a_cycle() {
    let app = common::app().await;
    let (base, comp) = setup(&app).await;
    let (_, a) = threat(&app, &base, &comp, "A", json!({})).await;
    let (_, b) = threat(&app, &base, &comp, "B", json!({"parentId": id(&a)})).await;

    // Unknown parent and a parent of another model are refused.
    let (other_base, other_comp) = setup(&app).await;
    let (_, foreign) = threat(&app, &other_base, &other_comp, "F", json!({})).await;
    for p in [uuid::Uuid::new_v4().to_string(), id(&foreign)] {
        let (st, _) = threat(&app, &base, &comp, "C", json!({"parentId": p})).await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{p}");
    }
    // A under B (B is under A) is a cycle; so is A under itself.
    for parent in [id(&b), id(&a)] {
        let (st, v) = app
            .send_if_match(
                "PUT",
                &format!("{base}/threats/{}", id(&a)),
                a["version"].as_i64().unwrap(),
                json!({"title": "A", "category": "spoofing", "targets": [{"kind": "component", "id": comp}], "parentId": parent}),
            )
            .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{v}");
    }
}
