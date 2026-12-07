//! Management view, gate and security debt (ADR 0060).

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

async fn threat(app: &common::App, base: &str, comp: &str, title: &str, extra: Value) -> Value {
    let mut body = json!({"title": title, "category": "spoofing", "targets": [{"kind": "component", "id": comp}]});
    for (k, v) in extra.as_object().unwrap() {
        body[k] = v.clone();
    }
    let (st, v) = app
        .send("POST", &format!("{base}/threats"), Some(body))
        .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    v
}

#[tokio::test]
async fn the_gate_blocks_on_open_threats_at_or_above_the_level() {
    let app = common::app().await;
    let (base, comp) = setup(&app).await;
    let (_, g) = app.send("GET", &format!("{base}/gate"), None).await;
    assert_eq!(g["pass"], true);

    let hi = threat(
        &app,
        &base,
        &comp,
        "Critical one",
        json!({"status": "open", "current": {"likelihood": 5, "impact": 5}}),
    )
    .await;
    threat(
        &app,
        &base,
        &comp,
        "Low one",
        json!({"status": "open", "current": {"likelihood": 1, "impact": 1}}),
    )
    .await;
    threat(&app, &base, &comp, "Unrated", json!({"status": "open"})).await;

    let (st, g) = app.send("GET", &format!("{base}/gate"), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(g["pass"], false);
    assert_eq!(g["threshold"], "high");
    assert_eq!(g["blocking"].as_array().unwrap().len(), 1);
    assert_eq!(g["blocking"][0]["id"], id(&hi));
    assert_eq!(g["unassessed"], 1);

    // A lower bar blocks the low one too; a bad level is refused.
    let (_, g) = app
        .send("GET", &format!("{base}/gate?level=low"), None)
        .await;
    assert_eq!(g["blocking"].as_array().unwrap().len(), 2);
    let (st, _) = app
        .send("GET", &format!("{base}/gate?level=nope"), None)
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    // Accepting the critical one with a due date lifts the block and shows it as security debt.
    let (st, v) = app
        .send_if_match(
            "PUT",
            &format!("{base}/threats/{}", id(&hi)),
            hi["version"].as_i64().unwrap(),
            json!({"title": "Critical one", "category": "spoofing", "targets": [{"kind": "component", "id": comp}],
                   "status": "accepted", "treatment": "accept", "current": {"likelihood": 5, "impact": 5},
                   "acceptanceRationale": "Ship first", "acceptedBy": "CISO",
                   "acceptanceExpires": (chrono::Utc::now().date_naive() + chrono::Duration::days(10)).to_string()}),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, g) = app.send("GET", &format!("{base}/gate"), None).await;
    assert_eq!(g["pass"], true);
    let (st, d) = app
        .send("GET", &format!("{base}/security-debt"), None)
        .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(d[0]["state"], "expiring");
    assert_eq!(d[0]["acceptedBy"], "CISO");
}

#[tokio::test]
async fn the_management_view_counts_and_trends_without_changing_anything() {
    let app = common::app().await;
    let (base, comp) = setup(&app).await;
    threat(
        &app,
        &base,
        &comp,
        "A",
        json!({"status": "open", "current": {"likelihood": 5, "impact": 5}}),
    )
    .await;
    threat(
        &app,
        &base,
        &comp,
        "B",
        json!({"status": "open", "current": {"likelihood": 2, "impact": 2}}),
    )
    .await;
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/baselines"),
            Some(json!({"name": "v1"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED);
    threat(
        &app,
        &base,
        &comp,
        "C",
        json!({"status": "open", "current": {"likelihood": 5, "impact": 4}}),
    )
    .await;

    let (st, m) = app.send("GET", &format!("{base}/management"), None).await;
    assert_eq!(st, StatusCode::OK, "{m}");
    assert_eq!(m["openByLevel"]["critical"], 2);
    assert_eq!(m["topRisks"][0]["title"], "A");
    let trend = m["trend"].as_array().unwrap();
    assert_eq!(trend.len(), 2);
    assert_eq!(trend[0]["label"], "v1");
    assert_eq!(trend[0]["openByLevel"]["critical"], 1);
    assert_eq!(trend[1]["label"], "Now");
    assert_eq!(trend[1]["openByLevel"]["critical"], 2);
}

#[tokio::test]
async fn another_tenants_model_is_not_found() {
    let app = common::app().await;
    let project = app
        .store
        .create_project(
            "other",
            tm_storage::NamedFields {
                name: "P".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    let tm = app
        .store
        .create_threat_model(project, Default::default(), Default::default())
        .await
        .unwrap()
        .audit
        .id;
    for p in ["gate", "management", "security-debt"] {
        let (st, _) = app
            .send("GET", &format!("/threat-models/{tm}/{p}"), None)
            .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{p}");
    }
}

#[tokio::test]
async fn the_gate_can_also_block_cleartext_boundary_crossings() {
    let app = common::app().await;
    let (base, _) = setup(&app).await;
    let (st, r) = app
        .send(
            "POST",
            &format!("{base}/imports/accept"),
            Some(json!({
                "zones": [
                    {"name": "Outside", "kind": "internet", "trustLevel": 0},
                    {"name": "Inside", "kind": "internal", "trustLevel": 3}
                ],
                "components": [
                    {"name": "Web", "type": "web-frontend", "zone": "Outside"},
                    {"name": "Db", "type": "relational-database", "zone": "Inside"},
                    {"name": "Cache", "type": "cache", "zone": "Inside"}
                ],
                "flows": [
                    {"source": "Web", "target": "Db", "protocol": "mysql"},
                    {"source": "Web", "target": "Cache", "protocol": "mysql", "encrypted": "yes"}
                ]
            })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{r}");

    // Off by default: the call is unchanged and lists nothing.
    let (_, g) = app.send("GET", &format!("{base}/gate"), None).await;
    assert_eq!(g["pass"], true);
    assert_eq!(g["cleartextCrossings"], json!([]));

    let (st, g) = app
        .send(
            "GET",
            &format!("{base}/gate?blockCleartextCrossings=true"),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{g}");
    assert_eq!(g["pass"], false);
    let flows = g["cleartextCrossings"].as_array().unwrap();
    assert_eq!(flows.len(), 1, "an encrypted answer clears the flow");
    assert_eq!(flows[0]["name"], "Web → Db");
    assert_eq!(flows[0]["protocol"], "mysql");
}
