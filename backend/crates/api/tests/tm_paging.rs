//! Paging of the threat model lists (ADR 0027). Requires Docker.

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};
use tm_storage::NamedFields;

async fn threat_model(app: &common::App, tenant: &str) -> String {
    let project = app
        .store
        .create_project(
            tenant,
            NamedFields {
                name: "P".into(),
                description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    // Through the store, so a model of another tenant can exist too.
    let tm = app
        .store
        .create_threat_model(project, Default::default(), Default::default())
        .await
        .unwrap();
    format!("/threat-models/{}", tm.audit.id)
}

#[tokio::test]
async fn lists_come_as_pages_that_cover_every_item_once() {
    let app = common::app().await;
    let base = threat_model(&app, "dev").await;
    for i in 0..5 {
        let (st, v) = app
            .send(
                "POST",
                &format!("{base}/controls"),
                Some(json!({ "name": format!("C{i}"), "type": "preventive", "category": "identity-access" })),
            )
            .await;
        assert_eq!(st, StatusCode::CREATED, "{v}");
    }

    // Two items per page: three pages, every control once, in order.
    let mut titles: Vec<String> = Vec::new();
    let mut cursor: Option<String> = None;
    let mut pages = 0;
    loop {
        let path = match &cursor {
            Some(c) => format!("{base}/controls?limit=2&cursor={c}"),
            None => format!("{base}/controls?limit=2"),
        };
        let (st, page) = app.send("GET", &path, None).await;
        assert_eq!(st, StatusCode::OK, "{page}");
        titles.extend(
            page["items"]
                .as_array()
                .unwrap()
                .iter()
                .map(|c| c["name"].as_str().unwrap().to_owned()),
        );
        pages += 1;
        match page["nextCursor"].as_str() {
            Some(c) => cursor = Some(c.to_owned()),
            None => break,
        }
    }
    assert_eq!(pages, 3);
    assert_eq!(titles, ["C0", "C1", "C2", "C3", "C4"]);

    // The other paged lists answer pages too, and bad parameters are refused.
    for list in ["threats", "security-tests", "ai/proposals"] {
        let (st, page) = app.send("GET", &format!("{base}/{list}"), None).await;
        assert_eq!(st, StatusCode::OK, "{list}: {page}");
        assert!(page["items"].is_array(), "{list}");
        assert!(page["nextCursor"].is_null(), "{list}");
    }
    for bad in ["limit=0", "limit=501", "cursor=zzz"] {
        let (st, _) = app
            .send("GET", &format!("{base}/controls?{bad}"), None)
            .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
    // Plain collections stay arrays.
    let (_, zones): (_, Value) = app.send("GET", &format!("{base}/zones"), None).await;
    assert!(zones.is_array());
}

#[tokio::test]
async fn another_tenants_lists_and_cursors_are_not_found() {
    let app = common::app().await;
    let theirs = threat_model(&app, "someone-else").await;
    let mine = threat_model(&app, "dev").await;
    for list in ["controls", "threats", "security-tests", "ai/proposals"] {
        let (st, _) = app
            .send("GET", &format!("{theirs}/{list}?limit=1"), None)
            .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{list}");
    }
    // A cursor from my own list does not open the other tenant's list.
    for i in 0..2 {
        app.send(
            "POST",
            &format!("{mine}/controls"),
            Some(json!({ "name": format!("C{i}"), "type": "preventive", "category": "identity-access" })),
        )
        .await;
    }
    let (_, page) = app
        .send("GET", &format!("{mine}/controls?limit=1"), None)
        .await;
    let cursor = page["nextCursor"].as_str().unwrap();
    let (st, _) = app
        .send("GET", &format!("{theirs}/controls?cursor={cursor}"), None)
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}
