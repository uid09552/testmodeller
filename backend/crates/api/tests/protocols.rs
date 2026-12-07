//! Protocol catalogue, services and the attack surface (ADR 0065, ADR 0066).

mod common;

use axum::http::StatusCode;
use serde_json::{json, Value};

fn id(v: &Value) -> String {
    v["id"].as_str().unwrap().to_owned()
}

async fn setup(app: &common::App) -> (String, String, String) {
    let t = common::tree(&app.store, "dev").await;
    let (_, tm) = app
        .send(
            "POST",
            &format!("/projects/{}/threat-model", t.project),
            Some(json!({"name": "TM"})),
        )
        .await;
    let base = format!("/threat-models/{}", id(&tm));
    let mut ids = Vec::new();
    for n in ["Web", "API"] {
        let (_, c) = app
            .send(
                "POST",
                &format!("{base}/components"),
                Some(json!({"name": n, "type": "api", "assetIds": []})),
            )
            .await;
        ids.push(id(&c));
    }
    (base, ids[0].clone(), ids[1].clone())
}

#[tokio::test]
async fn the_catalogue_is_listed() {
    let app = common::app().await;
    let (st, c) = app.send("GET", "/protocols", None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(c["version"], 1);
    let ps = c["protocols"].as_array().unwrap();
    assert!(ps.len() >= 40);
    let https = ps.iter().find(|p| p["key"] == "https").unwrap();
    assert_eq!(
        (
            https["defaultPort"].as_u64(),
            https["encrypts"].as_bool(),
            https["layer"].as_str()
        ),
        (Some(443), Some(true), Some("application"))
    );
}

#[tokio::test]
async fn a_flows_protocol_is_matched_to_the_catalogue_and_checked_against_encryption() {
    let app = common::app().await;
    let (base, web, api) = setup(&app).await;
    let flow = |p: Value, enc: &str| {
        json!({"sourceId": web, "targetId": api, "relationship": "calls",
        "protocol": p, "port": 8443, "protocolVersion": "TLS 1.2", "encrypted": enc})
    };
    let (st, f) = app
        .send(
            "POST",
            &format!("{base}/flows"),
            Some(flow(json!("HTTPS/443"), "yes")),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{f}");
    assert_eq!(
        (
            f["protocol"].as_str(),
            f["port"].as_u64(),
            f["protocolVersion"].as_str()
        ),
        (Some("https"), Some(8443), Some("TLS 1.2"))
    );
    assert!(f["warnings"].as_array().unwrap().is_empty());

    let (_, f) = app
        .send(
            "POST",
            &format!("{base}/flows"),
            Some(flow(json!("MyBus"), "no")),
        )
        .await;
    assert_eq!(
        (f["protocol"].as_str(), f["protocolText"].as_str()),
        (Some("custom"), Some("MyBus"))
    );

    let (_, f) = app
        .send(
            "POST",
            &format!("{base}/flows"),
            Some(flow(json!("http"), "yes")),
        )
        .await;
    let codes: Vec<_> = f["warnings"]
        .as_array()
        .unwrap()
        .iter()
        .map(|w| w["code"].as_str().unwrap())
        .collect();
    assert_eq!(codes, ["PROTOCOL_CLEARTEXT_MARKED_ENCRYPTED"]);

    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/flows"),
            Some(json!({"sourceId": web, "targetId": api, "relationship": "calls", "port": 0})),
        )
        .await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
}

#[tokio::test]
async fn services_expose_components_and_make_the_attack_surface() {
    let app = common::app().await;
    let (base, web, api) = setup(&app).await;
    let svc = |c: &str, n: &str, p: &str, port: u16, ex: &str, purpose: &str, auth: &str| {
        json!({
        "componentId": c, "name": n, "protocol": p, "port": port, "exposure": ex, "purpose": purpose, "authentication": auth})
    };
    let (st, s1) = app
        .send(
            "POST",
            &format!("{base}/services"),
            Some(svc(
                &api, "web", "https", 443, "internet", "business", "oidc",
            )),
        )
        .await;
    assert_eq!(st, StatusCode::CREATED, "{s1}");
    let (_, s2) = app
        .send(
            "POST",
            &format!("{base}/services"),
            Some(svc(
                &api, "console", "https", 8443, "internet", "admin", "none",
            )),
        )
        .await;
    app.send(
        "POST",
        &format!("{base}/services"),
        Some(svc(&api, "ssh", "ssh", 22, "management", "admin", "key")),
    )
    .await;
    let (st, dup) = app
        .send(
            "POST",
            &format!("{base}/services"),
            Some(svc(&api, "web", "https", 443, "internal", "business", "x")),
        )
        .await;
    assert_eq!(st, StatusCode::CONFLICT, "{dup}");

    // internetFacing is derived for a component with services, the stored flag stays for one without.
    let (_, comps) = app.send("GET", &format!("{base}/components"), None).await;
    let by = |n: &str| {
        comps
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == n)
            .unwrap()
            .clone()
    };
    assert_eq!(by("API")["internetFacing"], true);
    assert_eq!(by("Web")["internetFacing"], false);

    let (_, surface) = app
        .send("GET", &format!("{base}/attack-surface"), None)
        .await;
    let names: Vec<_> = surface["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|e| e["name"].as_str().unwrap())
        .collect();
    assert_eq!(names[2], "ssh");
    assert_eq!(surface["byExposure"]["internet"], 2);
    assert_eq!(surface["flagged"], 1);
    let console = surface["entries"]
        .as_array()
        .unwrap()
        .iter()
        .find(|e| e["name"] == "console")
        .unwrap();
    assert_eq!(
        (
            console["flag"].as_str(),
            console["unauthenticated"].as_bool()
        ),
        (Some("admin-or-debug-service-exposed"), Some(true))
    );

    // A flow names the service of its target; the service must belong to the target.
    let flow = |target: &str, svc: &str| json!({"sourceId": web, "targetId": target, "relationship": "calls", "targetServiceId": svc});
    let (st, f) = app
        .send("POST", &format!("{base}/flows"), Some(flow(&api, &id(&s2))))
        .await;
    assert_eq!(st, StatusCode::CREATED, "{f}");
    assert_eq!(f["targetServiceId"], id(&s2));
    let (st, _) = app
        .send("POST", &format!("{base}/flows"), Some(flow(&web, &id(&s1))))
        .await;
    assert_eq!(st, StatusCode::UNPROCESSABLE_ENTITY);

    // Deleting a service keeps the flow.
    let (st, _) = app
        .send("DELETE", &format!("{base}/services/{}", id(&s2)), None)
        .await;
    assert_eq!(st, StatusCode::NO_CONTENT);
    let (_, f2) = app
        .send("GET", &format!("{base}/flows/{}", id(&f)), None)
        .await;
    assert!(f2["targetServiceId"].is_null());
}

#[tokio::test]
async fn another_tenants_services_are_not_reachable() {
    let app = common::app().await;
    let (base, web, api) = setup(&app).await;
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
    let comp = app
        .store
        .create_tm_component(
            tm,
            &tm_domain::threat::ArchComponentFields {
                name: "X".into(),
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
                asset_ids: vec![],
            },
        )
        .await
        .unwrap();
    let foreign = app
        .store
        .create_tm_service(
            tm,
            &tm_domain::threat::services::ServiceFields {
                component_id: comp,
                name: "s".into(),
                protocol: None,
                protocol_text: None,
                port: None,
                exposure: tm_domain::threat::services::Exposure::Internet,
                authentication: "none".into(),
                purpose: tm_domain::threat::services::ServicePurpose::Admin,
            },
        )
        .await
        .unwrap();

    for path in [
        format!("/threat-models/{tm}/services"),
        format!("/threat-models/{tm}/attack-surface"),
    ] {
        let (st, _) = app.send("GET", &path, None).await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{path}");
    }
    // Ids in a body are checked: a component or a service of another tenant is refused.
    let (st, _) = app
        .send(
            "POST",
            &format!("{base}/services"),
            Some(json!({"componentId": comp.to_string(), "name": "n", "exposure": "internal"})),
        )
        .await;
    assert!(st.is_client_error(), "{st}");
    let (st, _) = app
        .send("POST", &format!("{base}/flows"), Some(json!({"sourceId": web, "targetId": api, "relationship": "calls", "targetServiceId": foreign.to_string()})))
        .await;
    assert!(st.is_client_error(), "{st}");
    let (_, flows) = app.send("GET", &format!("{base}/flows"), None).await;
    assert!(flows.as_array().unwrap().is_empty());
}
