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

/// Creates a threat and answers its id.
async fn threat(app: &common::App, base: &str, body: Value) -> String {
    let (st, v) = app
        .send("POST", &format!("{base}/threats"), Some(body))
        .await;
    assert_eq!(st, StatusCode::CREATED, "{v}");
    v["id"].as_str().unwrap().to_owned()
}

fn ids_of(page: &Value) -> Vec<String> {
    page["items"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["displayId"].as_str().unwrap().to_owned())
        .collect()
}

#[tokio::test]
async fn threats_filter_sort_and_group_on_the_server() {
    let app = common::app().await;
    let base = threat_model(&app, "dev").await;
    let (st, comp) = app
        .send(
            "POST",
            &format!("{base}/components"),
            Some(json!({"name": "API", "type": "api"})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{comp}");
    let api = comp["id"].as_str().unwrap().to_owned();
    let (_, web) = app
        .send(
            "POST",
            &format!("{base}/components"),
            Some(json!({"name": "Web", "type": "web-frontend"})),
        )
        .await;
    let on_web = json!([{"kind": "component", "id": web["id"]}]);
    // THR-1 spoofing, high; THR-2 tampering on the API, low, owned; THR-3 spoofing, not rated.
    threat(
        &app,
        &base,
        json!({"title": "Stolen token", "category": "spoofing", "targets": on_web,
        "current": {"likelihood": 3, "impact": 4}}),
    )
    .await;
    threat(
        &app,
        &base,
        json!({"title": "Altered order", "category": "tampering",
        "targets": [{"kind": "component", "id": api}], "riskOwner": "Ada",
        "current": {"likelihood": 1, "impact": 1}}),
    )
    .await;
    threat(
        &app,
        &base,
        json!({"title": "Fake login page", "category": "spoofing", "targets": on_web}),
    )
    .await;

    let get = |q: &str| {
        let path = format!("{base}/threats?{q}");
        let app = &app;
        async move { app.send("GET", &path, None).await }
    };

    let (st, all) = get("").await;
    assert_eq!(st, StatusCode::OK, "{all}");
    assert_eq!(all["total"], 3);
    assert_eq!(ids_of(&all), ["THR-1", "THR-2", "THR-3"]);

    let (_, p) = get("category=spoofing").await;
    assert_eq!(
        (ids_of(&p), p["total"].clone()),
        (vec!["THR-1".to_owned(), "THR-3".to_owned()], json!(2))
    );
    let (_, p) = get("q=TOKEN").await;
    assert_eq!(ids_of(&p), ["THR-1"]);
    let (_, p) = get(&format!("target={api}")).await;
    assert_eq!(ids_of(&p), ["THR-2"]);
    let (_, p) = get("level=none").await;
    assert_eq!(ids_of(&p), ["THR-3"]);
    let (_, p) = get("owner=Ada").await;
    assert_eq!(ids_of(&p), ["THR-2"]);
    let (_, p) = get("owner=none&category=spoofing,tampering").await;
    assert_eq!(ids_of(&p), ["THR-1", "THR-3"]);

    // Sorting: missing scores last when descending; ties fall back to the number.
    let (_, p) = get("sort=currentScore:desc").await;
    assert_eq!(ids_of(&p), ["THR-1", "THR-2", "THR-3"]);
    let (_, p) = get("sort=title:asc").await;
    assert_eq!(ids_of(&p), ["THR-2", "THR-3", "THR-1"]);

    // Random access by offset, with the total of the filtered list.
    let (_, p) = get("sort=displayId:desc&offset=1&limit=1").await;
    assert_eq!(ids_of(&p), ["THR-2"]);
    assert_eq!(p["total"], 3);
    assert!(p["nextCursor"].is_string());
    let (_, p) = get("offset=99").await;
    assert!(ids_of(&p).is_empty());

    // Groups follow the same filters; "not set" comes last.
    let (st, g) = app
        .send(
            "GET",
            &format!("{base}/threats/groups?by=currentLevel"),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{g}");
    assert_eq!(g["total"], 3);
    let keys: Vec<(String, u64)> = g["groups"]
        .as_array()
        .unwrap()
        .iter()
        .map(|x| {
            (
                x["key"].as_str().unwrap().to_owned(),
                x["count"].as_u64().unwrap(),
            )
        })
        .collect();
    assert_eq!(keys.last().unwrap(), &("none".to_owned(), 1));
    assert_eq!(keys.iter().map(|k| k.1).sum::<u64>(), 3);
    let (_, g) = app
        .send(
            "GET",
            &format!("{base}/threats/groups?by=category&owner=none"),
            None,
        )
        .await;
    assert_eq!(
        g["groups"],
        json!([{"key": "spoofing", "label": "Spoofing", "count": 2}])
    );

    for bad in [
        "status=nope",
        "sort=scenario",
        "sort=title:up",
        "offset=-1",
        "offset=1&cursor=bzE",
        "levelView=residual",
    ] {
        let (st, _) = get(bad).await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
    for bad in ["", "by=scenario"] {
        let (st, _) = app
            .send("GET", &format!("{base}/threats/groups?{bad}"), None)
            .await;
        assert_eq!(st, StatusCode::BAD_REQUEST, "{bad}");
    }
}

#[tokio::test]
async fn a_target_of_another_threat_model_is_not_found() {
    let app = common::app().await;
    let theirs = threat_model(&app, "someone-else").await;
    let mine = threat_model(&app, "dev").await;
    // A component of the other tenant's threat model, created through the store.
    let their_tm: uuid::Uuid = theirs.rsplit('/').next().unwrap().parse().unwrap();
    let foreign = app
        .store
        .create_tm_component(
            their_tm,
            &tm_domain::threat::ArchComponentFields {
                name: "Theirs".into(),
                description: None,
                component_type: tm_domain::threat::ArchComponentType::Api,
                owner: None,
                technology: None,
                criticality: None,
                internet_facing: false,
                zone_id: None,
                linked_component_id: None,
                linked_feature_id: None,
                linked_threat_model_id: None,
                asset_ids: Vec::new(),
            },
        )
        .await
        .unwrap();
    for path in ["threats", "threats/groups?by=status&"] {
        let sep = if path.contains('?') { "" } else { "?" };
        let (st, _) = app
            .send("GET", &format!("{mine}/{path}{sep}target={foreign}"), None)
            .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{path}");
    }
    let (st, _) = app
        .send("GET", &format!("{theirs}/threats/groups?by=status"), None)
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}
