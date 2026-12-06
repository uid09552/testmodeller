//! API keys and the MCP endpoint end to end (FR-090, FR-091). Requires Docker.

mod common;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use chrono::{Duration, Utc};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use tm_api::api_keys;
use tm_storage::NewApiKey;
use tower::ServiceExt;

/// POSTs a JSON-RPC message to `/mcp` with an optional key.
async fn mcp(app: &common::App, key: Option<&str>, message: Value) -> (StatusCode, Value) {
    let mut req = Request::builder()
        .method("POST")
        .uri("/api/v1/mcp")
        .header("content-type", "application/json");
    if let Some(k) = key {
        req = req.header("authorization", format!("Bearer {k}"));
    }
    let res = app
        .router
        .clone()
        .oneshot(req.body(Body::from(message.to_string())).unwrap())
        .await
        .unwrap();
    let status = res.status();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

async fn tool(app: &common::App, key: &str, name: &str, arguments: Value) -> Value {
    let (status, body) = mcp(
        app,
        Some(key),
        json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": { "name": name, "arguments": arguments } }),
    )
    .await;
    assert_eq!(status, StatusCode::OK, "{body}");
    body["result"].clone()
}

/// Stores a key directly, for roles and tenants dev mode cannot produce.
async fn stored_key(app: &common::App, tenant: &str, role: &str) -> String {
    let key = api_keys::generate();
    app.store
        .create_api_key(NewApiKey {
            tenant,
            subject: "someone",
            name: "test",
            prefix: &api_keys::display_prefix(&key),
            hash: &api_keys::hash(&key),
            role,
            project_id: None,
            expires_at: Some(Utc::now() + Duration::days(1)),
        })
        .await
        .unwrap();
    key
}

#[tokio::test]
async fn api_keys_drive_the_mcp_endpoint_within_their_tenant_and_role() {
    let app = common::app().await;
    let tree = common::tree(&app.store, "dev").await;

    // ── Key lifecycle over REST ─────────────────────────────────────────────
    let (status, created) = app
        .send(
            "POST",
            "/me/api-keys",
            Some(json!({ "name": "VS Code", "expiresInDays": 30 })),
        )
        .await;
    assert_eq!(status, StatusCode::CREATED, "{created}");
    let key = created["key"].as_str().unwrap().to_owned();
    assert!(key.starts_with("tm_"));
    assert_eq!(created["role"], "Editor");
    assert!(key.starts_with(created["prefix"].as_str().unwrap()));

    let (_, listed) = app.send("GET", "/me/api-keys", None).await;
    assert_eq!(listed.as_array().unwrap().len(), 1);
    assert!(listed[0].get("key").is_none(), "the secret is never listed");

    for bad in [
        json!({ "name": "" }),
        json!({ "name": "x", "expiresInDays": 400 }),
    ] {
        let (status, _) = app.send("POST", "/me/api-keys", Some(bad)).await;
        assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    }

    // ── MCP protocol ────────────────────────────────────────────────────────
    let (status, init) = mcp(&app, Some(&key), json!({ "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": { "protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": { "name": "test" } } })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(init["result"]["serverInfo"]["name"], "testmodeller");
    let (status, _) = mcp(
        &app,
        Some(&key),
        json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }),
    )
    .await;
    assert_eq!(status, StatusCode::ACCEPTED);
    let (_, list) = mcp(
        &app,
        Some(&key),
        json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/list" }),
    )
    .await;
    assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 40);

    // ── Tools run through the real API ──────────────────────────────────────
    let projects = tool(&app, &key, "tm_list_projects", json!({})).await;
    assert_eq!(projects["isError"], false, "{projects}");
    assert_eq!(
        projects["structuredContent"]["projects"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    let model = tool(&app, &key, "tm_get_model", json!({ "modelId": tree.model })).await;
    assert_eq!(model["isError"], false, "{model}");
    assert_eq!(
        model["structuredContent"]["model"]["states"]
            .as_array()
            .unwrap()
            .len(),
        4
    );
    assert!(
        model["structuredContent"]["validation"].is_array(),
        "issues, empty when valid"
    );

    // Tags (ADR 0046): set on each kind through the real API, then found by the search tool.
    for (kind, element) in [
        ("project", tree.project),
        ("component", tree.component),
        ("feature", tree.feature),
        ("model", tree.model),
    ] {
        let set = tool(
            &app,
            &key,
            "tm_set_tags",
            json!({ "kind": kind, "id": element, "add": ["mcp-label"] }),
        )
        .await;
        assert_eq!(set["isError"], false, "{kind}: {set}");
        assert_eq!(
            set["structuredContent"]["tags"],
            json!(["mcp-label"]),
            "{kind}"
        );
    }
    let found = tool(
        &app,
        &key,
        "tm_search",
        json!({ "projectId": tree.project, "query": "MCP-LABEL" }),
    )
    .await;
    assert_eq!(found["isError"], false, "{found}");
    let hits = found["structuredContent"]["hits"].as_array().unwrap();
    for element in [tree.component, tree.feature, tree.model] {
        assert!(
            hits.iter().any(|h| h["id"] == json!(element)),
            "{element} not found by its tag in {hits:?}"
        );
    }

    let generated = tool(
        &app,
        &key,
        "tm_generate_test_cases",
        json!({ "modelId": tree.model, "save": true }),
    )
    .await;
    assert_eq!(generated["isError"], false, "{generated}");
    let cases = tool(
        &app,
        &key,
        "tm_list_test_cases",
        json!({ "modelId": tree.model }),
    )
    .await;
    assert!(!cases["structuredContent"]["testCases"]
        .as_array()
        .unwrap()
        .is_empty());
    let gherkin = tool(
        &app,
        &key,
        "tm_export",
        json!({ "projectId": tree.project, "format": "gherkin" }),
    )
    .await;
    assert!(
        gherkin["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Feature"),
        "{gherkin}"
    );

    let saved = tool(&app, &key, "tm_save_model", json!({
        "featureId": tree.feature, "name": "From MCP",
        "states": [{ "id": "a", "name": "A", "kind": "initial" }, { "id": "b", "name": "B", "kind": "final" }],
        "transitions": [{ "from": "a", "to": "b", "event": "go" }]
    })).await;
    assert_eq!(saved["isError"], false, "{saved}");

    // ── A read-only key reads but cannot write ──────────────────────────────
    let reader = stored_key(&app, "dev", "User").await;
    let read = tool(
        &app,
        &reader,
        "tm_get_model",
        json!({ "modelId": tree.model }),
    )
    .await;
    assert_eq!(read["isError"], false);
    let write = tool(
        &app,
        &reader,
        "tm_generate_test_cases",
        json!({ "modelId": tree.model }),
    )
    .await;
    assert_eq!(write["isError"], true);
    assert!(write["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("403"));

    // ── Another tenant's key sees nothing of this tenant ────────────────────
    let stranger = stored_key(&app, "other", "Editor").await;
    let none = tool(&app, &stranger, "tm_list_projects", json!({})).await;
    assert_eq!(
        none["structuredContent"]["projects"]
            .as_array()
            .unwrap()
            .len(),
        0
    );
    let hidden = tool(
        &app,
        &stranger,
        "tm_get_model",
        json!({ "modelId": tree.model }),
    )
    .await;
    assert_eq!(hidden["isError"], true);
    assert!(hidden["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("404"));

    // ── Bad, revoked and misplaced keys ─────────────────────────────────────
    let ping = json!({ "jsonrpc": "2.0", "id": 9, "method": "ping" });
    let (status, _) = mcp(&app, Some("tm_0000"), ping.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = mcp(&app, Some(&api_keys::generate()), ping.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);

    let id = created["id"].as_str().unwrap();
    let (status, _) = app
        .send("DELETE", &format!("/me/api-keys/{id}"), None)
        .await;
    assert_eq!(status, StatusCode::NO_CONTENT);
    let (status, _) = mcp(&app, Some(&key), ping.clone()).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _) = app
        .send("DELETE", &format!("/me/api-keys/{id}"), None)
        .await;
    assert_eq!(status, StatusCode::NOT_FOUND);

    // Dev mode, like every other endpoint, runs without a header.
    let (status, _) = mcp(&app, None, ping).await;
    assert_eq!(status, StatusCode::OK);

    // No stream on GET.
    let res = app
        .router
        .clone()
        .oneshot(Request::get("/api/v1/mcp").body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(res.status(), StatusCode::METHOD_NOT_ALLOWED);
}

#[tokio::test]
async fn new_tools_respect_tenant_and_role() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "other").await;
    let editor = stored_key(&app, "dev", "Editor").await;
    let viewer = stored_key(&app, "dev", "User").await;
    let (_, tc) = app
        .send(
            "POST",
            &format!("/features/{}/test-cases", mine.feature),
            Some(json!({ "name": "Case", "steps": [{ "action": "a", "expected": "b" }] })),
        )
        .await;
    let id = tc["id"].as_str().unwrap();

    // An editor changes one field; the steps are kept.
    let r = tool(
        &app,
        &editor,
        "tm_update_test_case",
        json!({ "testCaseId": id, "name": "Renamed" }),
    )
    .await;
    assert_eq!(r["isError"], false, "{r}");
    let (_, now) = app.send("GET", &format!("/test-cases/{id}"), None).await;
    assert_eq!(now["name"], "Renamed");
    assert_eq!(now["steps"].as_array().unwrap().len(), 1);

    // A viewer may not write.
    let r = tool(
        &app,
        &viewer,
        "tm_update_test_case",
        json!({ "testCaseId": id, "name": "Nope" }),
    )
    .await;
    assert_eq!(r["isError"], true);

    // Another tenant's test case, model and project are not found.
    let other_tc = uuid::Uuid::new_v4();
    for (name, args) in [
        (
            "tm_update_test_case",
            json!({ "testCaseId": other_tc, "name": "x" }),
        ),
        (
            "tm_patch_model",
            json!({ "modelId": theirs.model, "name": "x" }),
        ),
        (
            "tm_get_project_status",
            json!({ "projectId": theirs.project }),
        ),
        ("tm_triage_failures", json!({ "projectId": theirs.project })),
    ] {
        let r = tool(&app, &editor, name, args).await;
        assert_eq!(r["isError"], true, "{name}: {r}");
    }

    // The status of my own project works end to end.
    let r = tool(
        &app,
        &viewer,
        "tm_get_project_status",
        json!({ "projectId": mine.project }),
    )
    .await;
    assert_eq!(r["isError"], false, "{r}");
    assert_eq!(
        r["structuredContent"]["models"].as_array().unwrap().len(),
        1
    );
}

#[tokio::test]
async fn threat_model_and_disaster_recovery_tools_work_within_tenant_and_role() {
    let app = common::app().await;
    let mine = common::tree(&app.store, "dev").await;
    let theirs = common::tree(&app.store, "other").await;
    let editor = stored_key(&app, "dev", "Editor").await;
    let viewer = stored_key(&app, "dev", "User").await;
    let ok = |r: &Value| assert_eq!(r["isError"], false, "{r}");
    let refused = |r: &Value, why: &str| assert_eq!(r["isError"], true, "{why}: {r}");

    // ── threat risk analysis ──
    let p = mine.project.to_string();
    refused(
        &tool(&app, &viewer, "tm_tra_create", json!({ "projectId": p })).await,
        "a viewer cannot create",
    );
    let r = tool(
        &app,
        &editor,
        "tm_tra_create",
        json!({ "projectId": p, "scope": "Checkout" }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["threatModel"]["scope"], "Checkout");
    refused(
        &tool(&app, &editor, "tm_tra_create", json!({ "projectId": p })).await,
        "one per project",
    );
    let r = tool(&app, &viewer, "tm_tra_summary", json!({ "projectId": p })).await;
    ok(&r);
    assert!(r["structuredContent"]["summary"].is_object());

    // an item is created, changed (the other fields are kept) and listed; a viewer may not write
    let zone = json!({ "name": "Internet", "kind": "internet", "trustLevel": 0 });
    refused(
        &tool(
            &app,
            &viewer,
            "tm_tra_save_item",
            json!({ "projectId": p, "collection": "zones", "item": zone }),
        )
        .await,
        "a viewer cannot write",
    );
    let r = tool(
        &app,
        &editor,
        "tm_tra_save_item",
        json!({ "projectId": p, "collection": "zones", "item": zone }),
    )
    .await;
    ok(&r);
    let zone_id = r["structuredContent"]["item"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let r = tool(
        &app,
        &editor,
        "tm_tra_save_item",
        json!({ "projectId": p, "collection": "zones", "itemId": zone_id, "item": { "name": "Public internet" } }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["created"], false);
    assert_eq!(r["structuredContent"]["item"]["name"], "Public internet");
    assert_eq!(
        r["structuredContent"]["item"]["trustLevel"], 0,
        "the other fields are kept"
    );
    let r = tool(
        &app,
        &viewer,
        "tm_tra_list",
        json!({ "projectId": p, "collection": "zones" }),
    )
    .await;
    ok(&r);
    assert_eq!(
        r["structuredContent"]["items"][0]["name"],
        "Public internet"
    );
    let r = tool(
        &app,
        &viewer,
        "tm_tra_list",
        json!({ "projectId": p, "collection": "threats" }),
    )
    .await;
    ok(&r);
    ok(&tool(
        &app,
        &editor,
        "tm_tra_suggest_threats",
        json!({ "projectId": p }),
    )
    .await);
    refused(
        &tool(
            &app,
            &editor,
            "tm_tra_set_threat_status",
            json!({ "projectId": p, "threatIds": [uuid::Uuid::new_v4()], "status": "dismissed" }),
        )
        .await,
        "dismissing needs a reason",
    );
    ok(&tool(
        &app,
        &editor,
        "tm_tra_delete_item",
        json!({ "projectId": p, "collection": "zones", "itemId": zone_id }),
    )
    .await);
    let r = tool(
        &app,
        &viewer,
        "tm_tra_list",
        json!({ "projectId": p, "collection": "zones" }),
    )
    .await;
    assert_eq!(r["structuredContent"]["items"].as_array().unwrap().len(), 0);

    // ── disaster recovery ──
    refused(
        &tool(&app, &viewer, "tm_dr_get_plan", json!({ "projectId": p })).await,
        "no plan yet",
    );
    refused(
        &tool(
            &app,
            &editor,
            "tm_dr_save_item",
            json!({ "projectId": p, "kind": "elements", "data": { "name": "db" } }),
        )
        .await,
        "an item does not create a plan",
    );
    refused(
        &tool(
            &app,
            &viewer,
            "tm_dr_create_plan",
            json!({ "projectId": p }),
        )
        .await,
        "a viewer cannot create",
    );
    ok(&tool(
        &app,
        &editor,
        "tm_dr_create_plan",
        json!({ "projectId": p }),
    )
    .await);
    refused(
        &tool(
            &app,
            &editor,
            "tm_dr_create_plan",
            json!({ "projectId": p }),
        )
        .await,
        "one plan per project",
    );
    let r = tool(
        &app,
        &editor,
        "tm_dr_update_plan",
        json!({ "projectId": p, "owner": "Platform", "criticality": "tier1", "rtoMinutes": 60, "mtpdMinutes": 240 }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["plan"]["owner"], "Platform");
    // omitted fields are kept
    let r = tool(
        &app,
        &editor,
        "tm_dr_update_plan",
        json!({ "projectId": p, "rpoMinutes": 15 }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["plan"]["rtoMinutes"], 60);
    assert_eq!(r["structuredContent"]["plan"]["rpoMinutes"], 15);

    let r = tool(
        &app,
        &editor,
        "tm_dr_save_item",
        json!({ "projectId": p, "kind": "elements", "data": { "name": "db", "rtoMinutes": 30 } }),
    )
    .await;
    ok(&r);
    let element = r["structuredContent"]["item"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let r = tool(
        &app,
        &editor,
        "tm_dr_save_item",
        json!({ "projectId": p, "kind": "elements", "itemId": element, "data": { "description": "Primary database" } }),
    )
    .await;
    ok(&r);
    assert_eq!(
        r["structuredContent"]["item"]["data"]["rtoMinutes"], 30,
        "the other fields are kept"
    );
    refused(
        &tool(
            &app,
            &editor,
            "tm_dr_save_item",
            json!({ "projectId": p, "kind": "elements", "data": { "name": "x", "nonsense": 1 } }),
        )
        .await,
        "unknown fields are rejected",
    );
    let r = tool(
        &app,
        &viewer,
        "tm_dr_list_items",
        json!({ "projectId": p, "kind": "elements" }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["items"][0]["data"]["name"], "db");
    let r = tool(&app, &viewer, "tm_dr_get_plan", json!({ "projectId": p })).await;
    ok(&r);
    assert_eq!(r["structuredContent"]["counts"]["elements"], 1);
    for analysis in [
        "readiness",
        "dependency-analysis",
        "strategy-check",
        "compliance",
        "disruption-suggestions",
    ] {
        ok(&tool(
            &app,
            &viewer,
            "tm_dr_analyse",
            json!({ "projectId": p, "analysis": analysis }),
        )
        .await);
    }
    let r = tool(
        &app,
        &viewer,
        "tm_dr_get_handbook",
        json!({ "projectId": p }),
    )
    .await;
    ok(&r);
    assert!(r["structuredContent"]["markdown"]
        .as_str()
        .unwrap()
        .contains('#'));
    let r = tool(&app, &viewer, "tm_dr_list_plans", json!({})).await;
    ok(&r);
    assert_eq!(
        r["structuredContent"]["services"].as_array().unwrap().len(),
        1
    );
    ok(&tool(
        &app,
        &editor,
        "tm_dr_delete_item",
        json!({ "projectId": p, "kind": "elements", "itemId": element }),
    )
    .await);

    // the STRIDE matrix: readable by a viewer, a decision needs an editor and a reason
    let r = tool(
        &app,
        &viewer,
        "tm_tra_get_stride_matrix",
        json!({ "projectId": p }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["method"], "tra");
    let r = tool(
        &app,
        &editor,
        "tm_tra_save_item",
        json!({ "projectId": p, "collection": "components", "item": { "name": "Web", "type": "web-frontend" } }),
    )
    .await;
    ok(&r);
    let comp = r["structuredContent"]["item"]["id"]
        .as_str()
        .unwrap()
        .to_owned();
    let na = json!({ "projectId": p, "kind": "component", "targetId": comp, "category": "spoofing", "reason": "no accounts" });
    refused(
        &tool(
            &app,
            &viewer,
            "tm_tra_set_stride_cell_not_applicable",
            na.clone(),
        )
        .await,
        "a viewer cannot decide",
    );
    refused(
        &tool(
            &app,
            &editor,
            "tm_tra_set_stride_cell_not_applicable",
            json!({ "projectId": p, "kind": "component", "targetId": comp, "category": "spoofing", "reason": " " }),
        )
        .await,
        "a reason is required",
    );
    let r = tool(&app, &editor, "tm_tra_set_stride_cell_not_applicable", na).await;
    ok(&r);
    let decision = r["structuredContent"]["decisionId"]
        .as_str()
        .unwrap()
        .to_owned();
    let r = tool(
        &app,
        &editor,
        "tm_tra_set_stride_cell_not_applicable",
        json!({ "projectId": p, "remove": decision }),
    )
    .await;
    ok(&r);
    assert_eq!(r["structuredContent"]["removed"], true);

    // ── another tenant's project is not found by any of them ──
    let other = theirs.project.to_string();
    for (name, args) in [
        ("tm_tra_get_stride_matrix", json!({ "projectId": other })),
        ("tm_tra_get_requirements", json!({ "projectId": other })),
        (
            "tm_tra_set_stride_cell_not_applicable",
            json!({ "projectId": other, "kind": "component", "targetId": comp, "category": "spoofing", "reason": "x" }),
        ),
        ("tm_tra_create", json!({ "projectId": other })),
        ("tm_tra_summary", json!({ "projectId": other })),
        (
            "tm_tra_list",
            json!({ "projectId": other, "collection": "zones" }),
        ),
        (
            "tm_tra_save_item",
            json!({ "projectId": other, "collection": "zones", "item": { "name": "x", "kind": "internet", "trustLevel": 0 } }),
        ),
        ("tm_tra_suggest_threats", json!({ "projectId": other })),
        ("tm_dr_create_plan", json!({ "projectId": other })),
        ("tm_dr_get_plan", json!({ "projectId": other })),
        (
            "tm_dr_update_plan",
            json!({ "projectId": other, "owner": "x" }),
        ),
        (
            "tm_dr_list_items",
            json!({ "projectId": other, "kind": "elements" }),
        ),
        (
            "tm_dr_save_item",
            json!({ "projectId": other, "kind": "elements", "data": { "name": "x" } }),
        ),
        (
            "tm_dr_analyse",
            json!({ "projectId": other, "analysis": "readiness" }),
        ),
        ("tm_dr_get_handbook", json!({ "projectId": other })),
    ] {
        refused(&tool(&app, &editor, name, args).await, name);
    }
    assert!(
        app.store.get_dr_service(theirs.project).await.is_err(),
        "no plan was made for the other tenant"
    );
    // and ids that are not UUIDs never reach a route
    refused(
        &tool(
            &app,
            &editor,
            "tm_dr_get_plan",
            json!({ "projectId": "../x" }),
        )
        .await,
        "not a uuid",
    );
    refused(
        &tool(
            &app,
            &editor,
            "tm_tra_list",
            json!({ "projectId": p, "collection": "../../x" }),
        )
        .await,
        "not a collection",
    );
}

// ── The stateless revision and OAuth metadata (ADR 0024) ─────────────────────

use std::sync::Arc;
use std::time::Duration as StdDuration;

use tm_api::auth::AuthConfig;
use tm_api::mcp_http::OAuthResource;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, AppState};

/// The app's store behind a router with OAuth metadata configured; JWT mode with an
/// unreachable JWKS when `jwt`, so a request without an API key is refused.
fn oauth_router(app: &common::App, jwt: bool) -> axum::Router {
    let secrets = Arc::new(SecretStore::from_bytes(&[7u8; 32], KeySource::Configured).unwrap());
    let state = AppState::new(app.store.clone(), None, secrets).with_oauth(OAuthResource {
        public_url: "https://tm.example.com".into(),
        authorization_server: "https://idp.example.com/realms/tm".into(),
    });
    let config = jwt.then(|| AuthConfig {
        jwks_url: "http://127.0.0.1:9/jwks".into(),
        tenant_claim: "tenant".into(),
        role_claim: "role".into(),
        issuer: None,
        audience: None,
        cache: StdDuration::from_secs(60),
        min_refresh: StdDuration::from_secs(60),
    });
    router(state, auth_mode(config))
}

async fn raw(
    router: &axum::Router,
    method: &str,
    uri: &str,
    headers: &[(&str, &str)],
    body: Option<Value>,
) -> (StatusCode, axum::http::HeaderMap, Value) {
    let mut req = Request::builder().method(method).uri(uri);
    for (k, v) in headers {
        req = req.header(*k, *v);
    }
    let res = router
        .clone()
        .oneshot(
            req.body(body.map_or_else(Body::empty, |b| Body::from(b.to_string())))
                .unwrap(),
        )
        .await
        .unwrap();
    let status = res.status();
    let headers = res.headers().clone();
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        headers,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn the_stateless_revision_works_over_http_with_its_headers_and_statuses() {
    let app = common::app().await;
    let meta = json!({
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": {}
    });
    let key = stored_key(&app, "dev", "Editor").await;
    let auth = format!("Bearer {key}");
    let h = |method: &'static str, name: Option<&'static str>| {
        let mut v = vec![
            ("content-type", "application/json"),
            ("mcp-protocol-version", "2026-07-28"),
            ("mcp-method", method),
        ];
        if let Some(n) = name {
            v.push(("mcp-name", n));
        }
        v
    };
    let mut headers = h("server/discover", None);
    headers.push(("authorization", auth.as_str()));
    let (st, _, v) = raw(
        &app.router,
        "POST",
        "/api/v1/mcp",
        &headers,
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "server/discover", "params": { "_meta": meta } })),
    )
    .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    assert_eq!(v["result"]["resultType"], "complete");

    // A tool call runs as the key's identity, and a header mismatch is a 400.
    let call = json!({ "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": { "_meta": meta, "name": "tm_list_projects", "arguments": {} } });
    let mut ok_headers = h("tools/call", Some("tm_list_projects"));
    ok_headers.push(("authorization", auth.as_str()));
    let (st, _, v) = raw(
        &app.router,
        "POST",
        "/api/v1/mcp",
        &ok_headers,
        Some(call.clone()),
    )
    .await;
    assert_eq!(
        (st, v["result"]["isError"].clone()),
        (StatusCode::OK, json!(false)),
        "{v}"
    );
    let mut bad = h("tools/call", Some("tm_search"));
    bad.push(("authorization", auth.as_str()));
    let (st, _, v) = raw(&app.router, "POST", "/api/v1/mcp", &bad, Some(call)).await;
    assert_eq!(st, StatusCode::BAD_REQUEST);
    assert_eq!(v["error"]["code"], -32020);

    // Removed methods are 404; the earlier handshake still works without MCP headers.
    let mut ping = h("ping", None);
    ping.push(("authorization", auth.as_str()));
    let (st, _, _) = raw(
        &app.router,
        "POST",
        "/api/v1/mcp",
        &ping,
        Some(json!({ "jsonrpc": "2.0", "id": 3, "method": "ping", "params": { "_meta": meta } })),
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);
    let (st, _, v) = raw(
        &app.router,
        "POST",
        "/api/v1/mcp",
        &[
            ("authorization", auth.as_str()),
            ("content-type", "application/json"),
        ],
        Some(json!({ "jsonrpc": "2.0", "id": 4, "method": "initialize",
            "params": { "protocolVersion": "2025-06-18", "capabilities": {} } })),
    )
    .await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(v["result"]["protocolVersion"], "2025-06-18");
}

#[tokio::test]
async fn protected_resource_metadata_is_served_only_when_configured_and_401_points_to_it() {
    let app = common::app().await;
    // Not configured: not found, and a 401 carries no pointer.
    let (st, _, _) = raw(
        &app.router,
        "GET",
        "/.well-known/oauth-protected-resource",
        &[],
        None,
    )
    .await;
    assert_eq!(st, StatusCode::NOT_FOUND);

    let configured = oauth_router(&app, true);
    for path in [
        "/.well-known/oauth-protected-resource",
        "/.well-known/oauth-protected-resource/api/v1/mcp",
    ] {
        let (st, _, v) = raw(&configured, "GET", path, &[], None).await;
        assert_eq!(st, StatusCode::OK, "{path}");
        assert_eq!(v["resource"], "https://tm.example.com/api/v1/mcp");
        assert_eq!(
            v["authorization_servers"],
            json!(["https://idp.example.com/realms/tm"])
        );
    }
    let (st, headers, _) = raw(
        &configured,
        "POST",
        "/api/v1/mcp",
        &[("content-type", "application/json")],
        Some(json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/list" })),
    )
    .await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    assert_eq!(
        headers[axum::http::header::WWW_AUTHENTICATE],
        "Bearer resource_metadata=\"https://tm.example.com/.well-known/oauth-protected-resource/api/v1/mcp\""
    );
    // The metadata is public: it needs no token even in JWT mode (checked above).
}

#[tokio::test]
async fn a_client_that_can_ask_cannot_accept_a_proposal_without_the_users_confirmation() {
    let app = common::app().await;
    let t = common::tree(&app.store, "dev").await;
    let key = stored_key(&app, "dev", "Editor").await;
    let stub = common::Stub::start().await;
    let (st, v) = app
        .send(
            "PUT",
            "/settings/ai",
            Some(json!({ "provider": "openai-compatible", "baseUrl": stub.base, "model": "m", "apiKey": "sk-1" })),
        )
        .await;
    assert_eq!(st, StatusCode::OK, "{v}");
    stub.answer(
        json!({ "proposals": [{ "rationale": "r", "testCase": { "name": "AI case",
        "steps": [{ "action": "a", "expected": "b" }] } }] }),
    );
    let (_, job) = app
        .send(
            "POST",
            "/ai/proposals",
            Some(json!({ "kind": "test-cases", "featureId": t.feature, "count": 1 })),
        )
        .await;
    let job_path = format!("/jobs/{}", job["id"].as_str().unwrap());
    let mut pid = String::new();
    for _ in 0..200 {
        let (_, j) = app.send("GET", &job_path, None).await;
        if j["status"] == "succeeded" {
            pid = j["proposalIds"][0].as_str().unwrap().to_owned();
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(25)).await;
    }
    assert!(!pid.is_empty(), "the job did not finish");

    let meta = json!({
        "io.modelcontextprotocol/protocolVersion": "2026-07-28",
        "io.modelcontextprotocol/clientCapabilities": { "elicitation": {} }
    });
    let auth = format!("Bearer {key}");
    let send = |params: Value| {
        let router = app.router.clone();
        let auth = auth.clone();
        async move {
            let req = Request::builder()
                .method("POST")
                .uri("/api/v1/mcp")
                .header("content-type", "application/json")
                .header("authorization", auth)
                .header("mcp-protocol-version", "2026-07-28")
                .header("mcp-method", "tools/call")
                .header("mcp-name", "tm_decide_proposal")
                .body(Body::from(
                    json!({ "jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": params })
                        .to_string(),
                ))
                .unwrap();
            let res = router.oneshot(req).await.unwrap();
            let bytes = res.into_body().collect().await.unwrap().to_bytes();
            serde_json::from_slice::<Value>(&bytes).unwrap()
        }
    };
    let args = json!({ "proposalId": pid, "decision": "accept" });

    // Asking returns input_required and changes nothing.
    let first =
        send(json!({ "_meta": meta, "name": "tm_decide_proposal", "arguments": args })).await;
    assert_eq!(first["result"]["resultType"], "input_required", "{first}");
    let state = first["result"]["requestState"].as_str().unwrap().to_owned();
    let (_, cases) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    assert!(
        cases["items"].as_array().unwrap().is_empty(),
        "nothing stored before confirmation"
    );

    // A declined confirmation and a tampered state accept nothing.
    for (state, action) in [
        (state.as_str(), "decline"),
        ("9999999999.deadbeef", "accept"),
    ] {
        let r = send(json!({
            "_meta": meta, "name": "tm_decide_proposal", "arguments": args,
            "requestState": state, "inputResponses": { "approve": { "action": action } }
        }))
        .await;
        assert_eq!(r["result"]["isError"], true, "{r}");
    }
    let (_, cases) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    assert!(cases["items"].as_array().unwrap().is_empty());

    // The signed state with the user's acceptance accepts it, once.
    let done = send(json!({
        "_meta": meta, "name": "tm_decide_proposal", "arguments": args,
        "requestState": state, "inputResponses": { "approve": { "action": "accept" } }
    }))
    .await;
    assert_eq!(done["result"]["isError"], false, "{done}");
    let (_, cases) = app
        .send("GET", &format!("/features/{}/test-cases", t.feature), None)
        .await;
    assert_eq!(cases["items"].as_array().unwrap().len(), 1);
    let again = send(json!({
        "_meta": meta, "name": "tm_decide_proposal", "arguments": args,
        "requestState": state, "inputResponses": { "approve": { "action": "accept" } }
    }))
    .await;
    assert_eq!(
        again["result"]["isError"], true,
        "a decided proposal cannot be accepted twice: {again}"
    );
}
