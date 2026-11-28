//! The JWT path end to end: signature, expiry, tenant claim, role-by-method rule and tenant
//! isolation (FR-040 to FR-045). A local server stands in for the identity provider's JWKS.
//! Requires Docker.
//!
//! The two EC keys below are throwaway test keys; they protect nothing.

mod common;

use std::sync::Arc;
use std::time::Duration;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::routing::get;
use axum::{Json, Router};
use http_body_util::BodyExt;
use jsonwebtoken::{encode, Algorithm, EncodingKey, Header};
use serde_json::{json, Value};
use tm_api::auth::AuthConfig;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, AppState};
use tower::ServiceExt;

const KEY_A: &str = "-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg17KWaAcdKaDu+1uJ
CBIwOBPP1dEmHLpg3pAhs+QjmEOhRANCAAR0b213lFYlt9gR7dJFmwjk9DjlNQ5B
CqFpUEHxTTiyks9jDJhZFa9ccar5HvY8DDy2VyfahE+QA4LMJUG0rhwV
-----END PRIVATE KEY-----";
const KEY_B: &str = "-----BEGIN PRIVATE KEY-----
MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQg7V1litIcc+61x+Tl
yT1RacrokhfzcZ0SgI6x/FjZFf6hRANCAATcDw9q4zlfnuRnBVjQDzj4goM7bn44
MxErMVBJm1JHJ7Z82ycWrfGFcHPqKKoq68Qrt0hriKaZtUhAcSmBaA8O
-----END PRIVATE KEY-----";

fn jwks() -> Value {
    // Only key A is published; key B signs tokens the server must refuse.
    json!({ "keys": [{
        "kty": "EC", "crv": "P-256", "alg": "ES256", "use": "sig", "kid": "a",
        "x": "dG9td5RWJbfYEe3SRZsI5PQ45TUOQQqhaVBB8U04spI", "y": "z2MMmFkVr1xxqvke9jwMPLZXJ9qET5ADgswlQbSuHBU"
    }] })
}

/// Serves the key set on a free local port; returns its URL.
async fn serve_jwks() -> String {
    let app = Router::new().route("/jwks", get(|| async { Json(jwks()) }));
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let url = format!("http://{}/jwks", listener.local_addr().unwrap());
    tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
    url
}

async fn jwt_router(app: &common::App) -> Router {
    let secrets = Arc::new(SecretStore::from_bytes(&[7u8; 32], KeySource::Configured).unwrap());
    let config = AuthConfig {
        jwks_url: serve_jwks().await,
        tenant_claim: "tenant".into(),
        role_claim: "roles".into(),
        issuer: None,
        audience: None,
        cache: Duration::from_secs(60),
        min_refresh: Duration::from_secs(1),
    };
    router(
        AppState::new(app.store.clone(), None, secrets),
        auth_mode(Some(config)),
    )
}

fn now() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64
}

/// A token signed with `pem` under key id `kid`, with the given claims plus `exp`.
fn token(pem: &str, kid: &str, mut claims: Value, exp_offset: i64) -> String {
    claims["exp"] = json!(now() + exp_offset);
    claims["sub"] = json!("someone");
    let mut header = Header::new(Algorithm::ES256);
    header.kid = Some(kid.into());
    encode(
        &header,
        &claims,
        &EncodingKey::from_ec_pem(pem.as_bytes()).unwrap(),
    )
    .unwrap()
}

fn editor(tenant: &str) -> String {
    token(
        KEY_A,
        "a",
        json!({ "tenant": tenant, "roles": ["Editor"] }),
        3600,
    )
}

async fn call(
    router: &Router,
    method: &str,
    path: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> (StatusCode, Value) {
    let mut req = Request::builder()
        .method(method)
        .uri(format!("/api/v1{path}"))
        .header("content-type", "application/json");
    if let Some(t) = token {
        req = req.header("authorization", format!("Bearer {t}"));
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
    let bytes = res.into_body().collect().await.unwrap().to_bytes();
    (
        status,
        serde_json::from_slice(&bytes).unwrap_or(Value::Null),
    )
}

#[tokio::test]
async fn tokens_are_verified_and_the_role_rule_applies_by_method() {
    let app = common::app().await;
    let router = jwt_router(&app).await;
    let project = json!({ "name": "P" });

    // No token, a malformed one, and one signed by a key the JWKS does not publish.
    let (st, _) = call(&router, "GET", "/projects", None, None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let (st, _) = call(&router, "GET", "/projects", Some("not-a-jwt"), None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);
    let stranger = token(
        KEY_B,
        "b",
        json!({ "tenant": "t1", "roles": ["Editor"] }),
        3600,
    );
    let (st, _) = call(&router, "GET", "/projects", Some(&stranger), None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Right key, wrong kid: refused too.
    let wrong_kid = token(
        KEY_A,
        "zzz",
        json!({ "tenant": "t1", "roles": ["Editor"] }),
        3600,
    );
    let (st, _) = call(&router, "GET", "/projects", Some(&wrong_kid), None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Expired.
    let expired = token(
        KEY_A,
        "a",
        json!({ "tenant": "t1", "roles": ["Editor"] }),
        -3600,
    );
    let (st, _) = call(&router, "GET", "/projects", Some(&expired), None).await;
    assert_eq!(st, StatusCode::UNAUTHORIZED);

    // Valid but without a tenant claim: not scoped to any data.
    let no_tenant = token(KEY_A, "a", json!({ "roles": ["Editor"] }), 3600);
    let (st, _) = call(&router, "GET", "/projects", Some(&no_tenant), None).await;
    assert_eq!(st, StatusCode::FORBIDDEN);

    // An Editor writes; a token without a role claim is a User and may only read.
    let editor_token = editor("t1");
    let (st, created) = call(
        &router,
        "POST",
        "/projects",
        Some(&editor_token),
        Some(project.clone()),
    )
    .await;
    assert_eq!(st, StatusCode::CREATED, "{created}");
    let reader = token(KEY_A, "a", json!({ "tenant": "t1" }), 3600);
    let (st, list) = call(&router, "GET", "/projects", Some(&reader), None).await;
    assert_eq!(st, StatusCode::OK);
    assert_eq!(list["items"].as_array().unwrap().len(), 1);
    for (method, path) in [
        ("POST", "/projects"),
        (
            "PATCH",
            &format!("/projects/{}", created["id"].as_str().unwrap()),
        ),
        (
            "DELETE",
            &format!("/projects/{}", created["id"].as_str().unwrap()),
        ),
    ] {
        let (st, _) = call(&router, method, path, Some(&reader), Some(project.clone())).await;
        assert_eq!(st, StatusCode::FORBIDDEN, "{method} {path}");
    }
}

#[tokio::test]
async fn one_tenant_cannot_see_or_change_another_tenants_data() {
    let app = common::app().await;
    let router = jwt_router(&app).await;
    let (_, mine) = call(
        &router,
        "POST",
        "/projects",
        Some(&editor("t1")),
        Some(json!({ "name": "Mine" })),
    )
    .await;
    let id = mine["id"].as_str().unwrap();

    let other = editor("t2");
    let (st, list) = call(&router, "GET", "/projects", Some(&other), None).await;
    assert_eq!(st, StatusCode::OK);
    assert!(list["items"].as_array().unwrap().is_empty());
    for (method, path) in [
        ("GET", format!("/projects/{id}")),
        ("GET", format!("/projects/{id}/tree")),
        ("DELETE", format!("/projects/{id}")),
        ("POST", format!("/projects/{id}/components")),
    ] {
        let (st, _) = call(
            &router,
            method,
            &path,
            Some(&other),
            Some(json!({ "name": "x" })),
        )
        .await;
        assert_eq!(st, StatusCode::NOT_FOUND, "{method} {path}");
    }
    // Still there for its owner.
    let (st, _) = call(
        &router,
        "GET",
        &format!("/projects/{id}"),
        Some(&editor("t1")),
        None,
    )
    .await;
    assert_eq!(st, StatusCode::OK);
}
