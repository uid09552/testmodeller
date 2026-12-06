//! Templates and linked threat models (ADR 0058).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn model(app: &common::App, tenant: &str) -> String {
    let project = app
        .store
        .create_project(
            tenant,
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
    let (_, tm) = app
        .send(
            "POST",
            &format!("/projects/{project}/threat-model"),
            Some(json!({"name": "TM"})),
        )
        .await;
    id(&tm)
}

async fn foreign(app: &common::App) -> String {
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
    app.store
        .create_threat_model(project, Default::default(), Default::default())
        .await
        .unwrap()
        .audit
        .id
        .to_string()
}

#[tokio::test]
async fn a_template_is_saved_and_instantiated_by_name() {
    let app = common::app().await;
    let src = model(&app, "dev").await;
    let b = format!("/threat-models/{src}");
    let (st, _) = app
        .send(
            "POST",
            &format!("{b}/imports/accept"),
            Some(json!({"components": [
                {"name": "Web", "type": "web-frontend"}, {"name": "DB", "type": "relational-database"}],
                "flows": [{"source": "Web", "target": "DB"}]})),
        )
        .await;
    assert_eq!(st, StatusCode::OK);

    let (st, t) = app
        .send(
            "POST",
            "/threat-model-templates",
            Some(json!({"name": "Web app", "threatModelId": src})),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{t}");
    assert_eq!(
        (t["components"].as_u64(), t["flows"].as_u64()),
        (Some(2), Some(1))
    );
    let (st, _) = app
        .send(
            "POST",
            "/threat-model-templates",
            Some(json!({"name": "Web app", "threatModelId": src})),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT);

    let dst = model(&app, "dev").await;
    let path = format!("/threat-models/{dst}/templates/{}/instantiate", id(&t));
    let (st, r) = app.send("POST", &path, None).await;
    assert_eq!(st, StatusCode::OK, "{r}");
    let (_, comps) = app
        .send("GET", &format!("/threat-models/{dst}/components"), None)
        .await;
    assert_eq!(comps.as_array().unwrap().len(), 2);
    // Names are taken now: nothing more is created.
    let (st, _) = app.send("POST", &path, None).await;
    assert_eq!(st, StatusCode::CONFLICT);
    let (_, comps) = app
        .send("GET", &format!("/threat-models/{dst}/components"), None)
        .await;
    assert_eq!(comps.as_array().unwrap().len(), 2);

    let (st, r) = app
        .send(
            "DELETE",
            &format!("/threat-model-templates/{}", id(&t)),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::NO_CONTENT, "{r}");
}

#[tokio::test]
async fn another_tenants_template_and_model_are_not_found() {
    let app = common::app().await;
    let mine = model(&app, "dev").await;
    let theirs = foreign(&app).await;
    let (st, _) = app
        .send(
            "POST",
            "/threat-model-templates",
            Some(json!({"name": "x", "threatModelId": theirs})),
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    let (_, t) = app
        .send(
            "POST",
            "/threat-model-templates",
            Some(json!({"name": "mine", "threatModelId": mine})),
        )
        .await;
    // Other tenant's own template list is separate: the dev tenant sees it, `other` would not.
    let (_, list) = app.send("GET", "/threat-model-templates", None).await;
    assert_eq!(list.as_array().unwrap().len(), 1);
    let (st, _) = app
        .send(
            "POST",
            &format!("/threat-models/{theirs}/templates/{}/instantiate", id(&t)),
            None,
        )
        .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
}

#[tokio::test]
async fn a_component_links_another_model_of_the_same_tenant_only() {
    let app = common::app().await;
    let a = model(&app, "dev").await;
    let b = model(&app, "dev").await;
    let foreign = foreign(&app).await;
    let path = format!("/threat-models/{a}/components");
    let body = |l: &str| json!({"name": "Billing", "type": "linked-threat-model", "linkedThreatModelId": l});

    for l in [foreign.as_str(), a.as_str()] {
        let (st, r) = app.send("POST", &path, Some(body(l))).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{l}: {r}");
    }
    let (st, c) = app.send("POST", &path, Some(body(&b))).await;
    assert_eq!(st, StatusCode::CREATED, "{c}");
    assert_eq!(c["linkedThreatModelId"], b);

    let (st, s) = app
        .send("GET", &format!("/threat-models/{a}/linked-summaries"), None)
        .await;
    assert_eq!(st, StatusCode::OK, "{s}");
    let s = s.as_array().unwrap();
    assert_eq!(s.len(), 1);
    assert_eq!(s[0]["threatModelId"], b);
    assert_eq!(s[0]["changedSinceLinked"], false);
}
