//! Requirement catalogues, their mapping to a threat model and the gap report (ADR 0052).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn threat_model(app: &common::App) -> (String, String) {
    let t = common::tree(&app.store, "dev").await;
    let (st, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(json!({"name": "TM"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{tm}");
    (format!("/threat-models/{}", id(&tm)), id(&tm))
}

#[tokio::test]
async fn a_catalogue_comes_from_a_starter_or_csv_and_is_imported_into() {
    let app = common::app().await;
    let (st, c) = app
        .send(
            "POST",
            "/requirement-catalogs",
            Some(json!({"starter": "owasp-asvs"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{c}");
    assert_eq!(
        (c["kind"].as_str(), c["itemCount"].as_i64()),
        (Some("requirements"), Some(14))
    );

    for (key, n) in [("iso-27001", 16), ("iec-62443", 7), ("owasp-top10", 10)] {
        let (st, c) = app
            .send(
                "POST",
                "/requirement-catalogs",
                Some(json!({"starter": key})),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{key}: {c}");
        assert_eq!(c["itemCount"].as_i64(), Some(n), "{key}");
    }

    let bad = [
        json!({"starter": "nope"}),
        json!({"name": "X"}),
        json!({"name": "X", "csv": "ref,text\na,x\na,y"}),
        json!({"name": "X", "kind": "poster", "csv": "ref,text\na,x"}),
    ];
    for b in bad {
        let (st, v) = app
            .send("POST", "/requirement-catalogs", Some(b.clone()))
            .await;
        assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY, "{b}: {v}");
    }

    let (st, _) = app
        .send(
            "POST",
            "/requirement-catalogs",
            Some(json!({"name": " ", "csv": "ref,text\na,x"})),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);

    let (st, cis) = app
        .send(
            "POST",
            "/requirement-catalogs",
            Some(json!({"name": "CIS Linux", "standard": "CIS", "kind": "benchmark",
                "csv": "ref,text,level,componentTypes\n1.1.1,Disable unused file systems,1,service;worker\n1.1.2,Separate /tmp,2,"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{cis}");
    let path = format!("/requirement-catalogs/{}", id(&cis));
    let (_, got) = app.send("GET", &path, None).await;
    assert_eq!(
        got["items"][0]["componentTypes"],
        json!(["service", "worker"])
    );
    assert_eq!(got["items"][1]["level"], 2);

    // Import adds and updates by reference.
    let (st, v) = app
        .send(
            "POST",
            &format!("{path}/import"),
            Some(json!({"csv": "ref,text\n1.1.2,Separate /tmp partition\n1.1.3,New item"})),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["itemCount"], 3);
    let (_, got) = app.send("GET", &path, None).await;
    assert_eq!(got["items"][1]["text"], "Separate /tmp partition");

    let (_, list) = app.send("GET", "/requirement-catalogs", None).await;
    assert_eq!(list.as_array().unwrap().len(), 5);
    assert_eq!(
        app.send("DELETE", &path, None).await.0,
        StatusCode::NO_CONTENT
    );
    assert_eq!(app.send("GET", &path, None).await.0, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn the_mapping_and_the_gap_report_follow_verified_controls() {
    let app = common::app().await;
    let (base, _) = threat_model(&app).await;
    let (_, cat) = app
        .send(
            "POST",
            "/requirement-catalogs",
            Some(json!({"name": "Mine", "csv": "ref,text\nR1,First\nR2,Second"})),
        )
        .await;
    let (_, rows) = app.send("GET", &format!("{base}/requirements"), None).await;
    assert_eq!(rows.as_array().unwrap().len(), 2);
    assert_eq!(rows[0]["status"], "open");
    let item = rows[0]["itemId"].as_str().unwrap().to_owned();

    let (_, ctl) = app
        .send(
            "POST",
            &format!("{base}/controls"),
            Some(json!({"name": "MFA", "type": "preventive", "category": "identity-access", "status": "implemented"})),
        )
        .await;
    let cpath = format!("{base}/controls/{}", id(&ctl));
    let put = format!("{base}/requirements/{item}");
    let body = json!({"status": "compliant", "note": "see MFA", "controlIds": [id(&ctl)]});
    let (st, v) = app.send("PUT", &put, Some(body.clone())).await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(
        (v["status"].as_str(), v["covered"].as_bool()),
        (Some("compliant"), Some(false))
    );

    let (_, report) = app
        .send("GET", &format!("{base}/requirements/report"), None)
        .await;
    let c = &report["catalogs"][0];
    assert_eq!(
        (c["total"].as_u64(), c["covered"].as_u64()),
        (Some(2), Some(0))
    );
    assert_eq!(c["gaps"].as_array().unwrap().len(), 2);
    assert_eq!(c["byStatus"]["compliant"], 1);
    assert_eq!(c["byStatus"]["open"], 1);

    // Verifying the control closes the gap.
    app.send(
        "POST",
        &format!("{cpath}/evidence"),
        Some(
            json!({"kind": "test-report", "title": "Pen test", "link": "https://x/r",
            "evidenceDate": "2026-10-01", "reviewer": "R"}),
        ),
    )
    .await;
    let (st, v) = app
        .send_if_match(
            "PUT",
            &cpath,
            1,
            json!({"name": "MFA", "type": "preventive", "category": "identity-access", "status": "verified"}),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    let (_, report) = app
        .send("GET", &format!("{base}/requirements/report"), None)
        .await;
    assert_eq!(report["catalogs"][0]["covered"], 1);
    assert_eq!(report["catalogs"][0]["gaps"].as_array().unwrap().len(), 1);
    assert_eq!(report["catalogs"][0]["gaps"][0]["ref"], "R2");

    // Links to unknown threats or controls are refused, and a bad status is a bad request.
    let stray = uuid::Uuid::new_v4();
    let (st, _) = app
        .send(
            "PUT",
            &put,
            Some(json!({"status": "open", "threatIds": [stray]})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _) = app
        .send("PUT", &put, Some(json!({"status": "perfect"})))
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(id(&cat).len(), 36);
}

/// AGENTS.md rule 10: another tenant's catalogue is not found by any route, its items cannot be
/// mapped, and a threat or control of another threat model cannot be linked.
#[tokio::test]
async fn catalogues_and_links_of_another_tenant_or_threat_model_are_not_found() {
    let app = common::app().await;
    let (base, _) = threat_model(&app).await;
    let theirs = app
        .store
        .create_catalog(
            "other",
            "Theirs",
            "X",
            "requirements",
            None,
            &[tm_domain::threat::requirements::NewItem {
                reference: "T1".into(),
                text: "t".into(),
                level: None,
                component_types: vec![],
            }],
            None,
        )
        .await
        .unwrap();
    let path = format!("/requirement-catalogs/{theirs}");
    assert_eq!(app.send("GET", &path, None).await.0, StatusCode::NOT_FOUND);
    assert_eq!(
        app.send("DELETE", &path, None).await.0,
        StatusCode::NOT_FOUND
    );
    assert_eq!(
        app.send(
            "POST",
            &format!("{path}/import"),
            Some(json!({"csv": "ref,text\na,b"}))
        )
        .await
        .0,
        StatusCode::NOT_FOUND
    );
    let (_, list) = app.send("GET", "/requirement-catalogs", None).await;
    assert!(list.as_array().unwrap().is_empty());
    let (_, rows) = app.send("GET", &format!("{base}/requirements"), None).await;
    assert!(rows.as_array().unwrap().is_empty());
    let items = app.store.get_catalog("other", theirs).await.unwrap().1;
    let foreign_item = items[0].id;
    let (st, _) = app
        .send(
            "PUT",
            &format!("{base}/requirements/{foreign_item}"),
            Some(json!({"status": "compliant"})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    // A control of another threat model is not found either.
    let (other_base, _) = threat_model(&app).await;
    let (_, ctl) = app
        .send(
            "POST",
            &format!("{other_base}/controls"),
            Some(json!({"name": "C", "type": "preventive", "category": "identity-access", "status": "planned"})),
        )
        .await;
    let (_, mine) = app
        .send(
            "POST",
            "/requirement-catalogs",
            Some(json!({"name": "Mine", "csv": "ref,text\nR1,First"})),
        )
        .await;
    let (_, rows) = app.send("GET", &format!("{base}/requirements"), None).await;
    let item = rows[0]["itemId"].as_str().unwrap();
    let (st, _) = app
        .send(
            "PUT",
            &format!("{base}/requirements/{item}"),
            Some(json!({"status": "open", "controlIds": [id(&ctl)]})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    assert_eq!(id(&mine).len(), 36);
}
