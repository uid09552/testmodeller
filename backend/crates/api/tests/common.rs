//! Shared setup for HTTP-level tests: a real PostgreSQL (Docker) behind the router in dev mode,
//! where the caller's tenant is `dev`.
//!
//! One container serves a whole test binary; each test gets a database of its own on it, so
//! tests stay isolated without paying for a container start each.
#![allow(dead_code)]

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};

use tokio::sync::OnceCell;

use axum::body::Body;
use axum::http::{Request, StatusCode};
use axum::Router;
use http_body_util::BodyExt;
use serde_json::{json, Value};
use sqlx::Connection;
use testcontainers::runners::AsyncRunner;
use testcontainers::{ContainerAsync, ImageExt};
use testcontainers_modules::postgres::Postgres;
use tm_api::secrets::{KeySource, SecretStore};
use tm_api::{auth_mode, router, AppState};
use tm_domain::{ModelGraph, State, StateKind, Transition};
use tm_storage::{FeatureFields, ModelMeta, NamedFields, Store};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tower::ServiceExt;
use uuid::Uuid;

/// The container of this test binary and its admin connection URL. It is never dropped, so it
/// lives until the process exits and Docker's reaper removes it.
static SERVER: OnceCell<(Option<ContainerAsync<Postgres>>, String)> = OnceCell::const_new();

async fn server() -> &'static str {
    let (_, url) = SERVER
        .get_or_init(|| async {
            // `TM_TEST_PG_URL` (`postgres://user:pw@host:port`) uses a server that is already
            // running, for machines without Docker.
            if let Ok(url) = std::env::var("TM_TEST_PG_URL") {
                return (None, url.trim_end_matches('/').to_owned());
            }
            let db = Postgres::default()
                .with_tag("17-alpine")
                .start()
                .await
                .expect("start PostgreSQL; is Docker running?");
            let host = db.get_host().await.unwrap();
            let port = db.get_host_port_ipv4(5432).await.unwrap();
            let url = format!("postgres://postgres:postgres@{host}:{port}");
            (Some(db), url)
        })
        .await;
    url
}

/// A fresh, empty database on the shared server; returns its connection URL.
pub async fn fresh_database() -> String {
    let base = server().await;
    let name = format!("t_{}", Uuid::new_v4().simple());
    let mut admin = sqlx::PgConnection::connect(&format!("{base}/postgres"))
        .await
        .unwrap();
    sqlx::query(&format!("CREATE DATABASE {name}"))
        .execute(&mut admin)
        .await
        .unwrap();
    format!("{base}/{name}")
}

pub struct App {
    pub store: Store,
    pub router: Router,
    pub url: String,
}

pub async fn app() -> App {
    app_with_ai_key(None).await
}

/// Like [`app`], with a provider key as if from `TM_AI_API_KEY`.
pub async fn app_with_ai_key(ai_key: Option<&str>) -> App {
    let url = fresh_database().await;
    let store = Store::connect(&url, 4).await.unwrap();
    let secrets = Arc::new(SecretStore::from_bytes(&[7u8; 32], KeySource::Configured).unwrap());
    let state = AppState::new(store.clone(), ai_key.map(str::to_owned), secrets);
    App {
        store,
        router: router(state, auth_mode(None)),
        url,
    }
}

impl App {
    pub async fn send(&self, method: &str, path: &str, body: Option<Value>) -> (StatusCode, Value) {
        self.send_raw(
            method,
            path,
            body.map(|b| ("application/json", b.to_string().into_bytes())),
        )
        .await
    }

    /// GET returning the body as text (exports).
    pub async fn get_text(&self, path: &str) -> (StatusCode, String) {
        let req = Request::builder()
            .uri(format!("/api/v1{path}"))
            .body(Body::empty())
            .unwrap();
        let res = self.router.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (status, String::from_utf8_lossy(&bytes).into_owned())
    }

    /// JSON request with an `If-Match` version.
    pub async fn send_if_match(
        &self,
        method: &str,
        path: &str,
        version: i64,
        body: Value,
    ) -> (StatusCode, Value) {
        let req = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"))
            .header("content-type", "application/json")
            .header("if-match", version.to_string())
            .body(Body::from(body.to_string()))
            .unwrap();
        let res = self.router.clone().oneshot(req).await.unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    pub async fn send_raw(
        &self,
        method: &str,
        path: &str,
        body: Option<(&str, Vec<u8>)>,
    ) -> (StatusCode, Value) {
        let mut req = Request::builder()
            .method(method)
            .uri(format!("/api/v1{path}"));
        let body = match body {
            Some((content_type, bytes)) => {
                req = req.header("content-type", content_type);
                Body::from(bytes)
            }
            None => Body::empty(),
        };
        let res = self
            .router
            .clone()
            .oneshot(req.body(body).unwrap())
            .await
            .unwrap();
        let status = res.status();
        let bytes = res.into_body().collect().await.unwrap().to_bytes();
        let json = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
        (status, json)
    }
}

/// Ids of a project with one component, feature and model.
pub struct Tree {
    pub project: Uuid,
    pub component: Uuid,
    pub feature: Uuid,
    pub model: Uuid,
    pub graph: ModelGraph,
}

fn state(name: &str, kind: StateKind) -> State {
    State {
        id: Uuid::new_v4(),
        name: name.into(),
        description: None,
        kind,
        position: None,
        requirements: Vec::new(),
        shared_state: None,
    }
}

fn tr(from: &State, to: &State, event: &str) -> Transition {
    Transition {
        id: Uuid::new_v4(),
        from: from.id,
        to: to.id,
        event: event.into(),
        guard: None,
        action: None,
        expected: None,
        weight: None,
        requirements: Vec::new(),
    }
}

/// Start -> Out -> In -> Done.
pub async fn tree(store: &Store, tenant: &str) -> Tree {
    let named = |n: &str| NamedFields {
        name: n.into(),
        description: None,
        tags: None,
    };
    let project = store
        .create_project(tenant, named("P"))
        .await
        .unwrap()
        .audit
        .id;
    let component = store
        .create_component(project, named("C"))
        .await
        .unwrap()
        .audit
        .id;
    let feature = store
        .create_feature(
            component,
            FeatureFields {
                name: "F".into(),
                description: None,
                scenario_description: None,
                tags: None,
            },
        )
        .await
        .unwrap()
        .audit
        .id;
    let (start, out, inn, done) = (
        state("Start", StateKind::Initial),
        state("Out", StateKind::Normal),
        state("In", StateKind::Normal),
        state("Done", StateKind::Final),
    );
    let graph = ModelGraph {
        variables: vec![],
        transitions: vec![
            tr(&start, &out, "open"),
            tr(&out, &inn, "login"),
            tr(&inn, &done, "close"),
        ],
        states: vec![start, out, inn, done],
    };
    let model = store
        .create_model(feature, "M", ModelMeta::default(), &graph)
        .await
        .unwrap()
        .summary
        .audit
        .id;
    Tree {
        project,
        component,
        feature,
        model,
        graph,
    }
}

/// An OpenAI-compatible endpoint that answers from a queue and records what it was sent.
pub struct Stub {
    pub base: String,
    answers: Arc<Mutex<VecDeque<String>>>,
    bodies: Arc<Mutex<Vec<String>>>,
}

impl Stub {
    pub async fn start() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/v1", listener.local_addr().unwrap());
        let answers: Arc<Mutex<VecDeque<String>>> = Arc::default();
        let bodies: Arc<Mutex<Vec<String>>> = Arc::default();
        let (a, b) = (answers.clone(), bodies.clone());
        tokio::spawn(async move {
            loop {
                let Ok((mut sock, _)) = listener.accept().await else {
                    return;
                };
                let (a, b) = (a.clone(), b.clone());
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut chunk = [0u8; 8192];
                    let (head_end, len) = loop {
                        let n = sock.read(&mut chunk).await.unwrap_or(0);
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                        let text = String::from_utf8_lossy(&buf).to_string();
                        if let Some(i) = text.find("\r\n\r\n") {
                            let len = text[..i]
                                .lines()
                                .find_map(|l| {
                                    l.to_lowercase()
                                        .strip_prefix("content-length:")
                                        .map(|v| v.trim().parse::<usize>().unwrap_or(0))
                                })
                                .unwrap_or(0);
                            break (i + 4, len);
                        }
                    };
                    while buf.len() < head_end + len {
                        let n = sock.read(&mut chunk).await.unwrap_or(0);
                        if n == 0 {
                            break;
                        }
                        buf.extend_from_slice(&chunk[..n]);
                    }
                    b.lock()
                        .unwrap()
                        .push(String::from_utf8_lossy(&buf[head_end..]).to_string());
                    let answer = a.lock().unwrap().pop_front().unwrap_or_else(|| "{}".into());
                    let body = json!({"choices": [{"message": {"content": answer}}]}).to_string();
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = sock.write_all(resp.as_bytes()).await;
                });
            }
        });
        Self {
            base,
            answers,
            bodies,
        }
    }

    pub fn answer(&self, v: Value) {
        self.answers.lock().unwrap().push_back(v.to_string());
    }

    pub fn requests(&self) -> Vec<String> {
        self.bodies.lock().unwrap().clone()
    }
}
