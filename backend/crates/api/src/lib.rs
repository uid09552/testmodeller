//! HTTP API for TestModeller. See docs/specification/05-api.md and openapi.yaml.

pub mod ai_service;
pub mod api_keys;
pub mod arch_drift;
pub mod arch_iac;
pub mod arch_import;
pub mod audit;
pub mod auth;
pub mod ci;
pub mod config;
pub mod dto;
pub mod egress;
pub mod error;
pub mod evidence;
pub mod extract;
pub mod handlers;
pub mod mcp_http;
pub mod paging;
pub mod results_import;
pub mod secrets;
pub mod tenant_guard;
pub mod threat_dto;
pub mod threat_query;
pub mod tracker;
pub mod webhooks;

use std::sync::Arc;

use axum::extract::DefaultBodyLimit;
use axum::routing::{get, patch, post, put};
use axum::Router;
use tm_storage::Store;

use crate::ai_service::AiService;
use crate::auth::{AuthMode, Authenticator};
use crate::handlers::{
    ai, api_keys as keys, arch_tasks as at, attack_trees as atree, audit_log, ci as cim,
    comments as cmt, dr, dr_evidence, drift, export, imports as imp, management as mgmt, models,
    notifications, organization as org, patterns as pat, releases as rel, requirements as req,
    surface, templates as tpl, test_cases as tc, test_results as results, threat_ai,
    threat_model as tmh, tracker as trk, use_cases as uc, views, webhooks as wh,
};

/// Maximum request body size for most routes: a model, layout or threat model.
const BODY_LIMIT: usize = 4 * 1024 * 1024;
/// Maximum request body size for imports and `/mcp`, which carries them.
/// An evidence upload: the largest file plus a little.
const EVIDENCE_BODY_LIMIT: usize = evidence::MAX_FILE_BYTES + 64 * 1024;
/// Default time for one request to a CI server.
pub const DEFAULT_CI_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(60);
const IMPORT_BODY_LIMIT: usize = 16 * 1024 * 1024;
/// Longest a request may take before it is answered with 503. AI work runs as
/// a job, so this bounds only synchronous work: generation, export, import.
const REQUEST_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(120);

/// Shared handler state.
#[derive(Clone)]
pub struct AppState {
    /// Persistence.
    pub store: Store,
    /// AI orchestration.
    pub ai: Arc<AiService>,
    /// OAuth protected resource metadata of `/mcp`, when configured (ADR 0024).
    pub oauth: Option<Arc<mcp_http::OAuthResource>>,
    /// Seals and opens webhook secrets.
    pub secrets: Arc<secrets::SecretStore>,
    /// Which addresses webhooks may call (ADR 0028).
    pub egress: egress::EgressPolicy,
    /// How long one request to a CI server may take (`TM_CI_TIMEOUT_SECS`, ADR 0079).
    pub ci_timeout: std::time::Duration,
}

impl AppState {
    /// Creates state from a store, an optional AI API key, and the secret
    /// store that persists it (see `secrets`).
    pub fn new(
        store: Store,
        ai_api_key: Option<String>,
        secrets: Arc<secrets::SecretStore>,
    ) -> Self {
        Self {
            ai: Arc::new(AiService::new(store.clone(), ai_api_key, secrets.clone())),
            store,
            oauth: None,
            secrets,
            egress: egress::EgressPolicy::default(),
            ci_timeout: DEFAULT_CI_TIMEOUT,
        }
    }

    /// Sets what outbound webhook requests may reach.
    pub fn with_egress(mut self, egress: egress::EgressPolicy) -> Self {
        self.egress = egress;
        self
    }

    /// Sets how long one request to a CI server may take.
    pub fn with_ci_timeout(mut self, timeout: std::time::Duration) -> Self {
        self.ci_timeout = timeout;
        self
    }

    /// Advertises an authorization server for `/mcp` (metadata only).
    pub fn with_oauth(mut self, oauth: mcp_http::OAuthResource) -> Self {
        self.oauth = Some(Arc::new(oauth));
        self
    }
}

/// Builds the authentication mode: dev mode skips validation (FR-040).
pub fn auth_mode(config: Option<auth::AuthConfig>) -> AuthMode {
    match config {
        Some(c) => AuthMode::Jwt(Arc::new(Authenticator::new(c))),
        None => AuthMode::Dev,
    }
}

/// Builds the `/api/v1` router.
///
/// `auth` decides whether tokens are validated. Every route except `/health`
/// and `/mcp` runs through authentication and the tenant guard, so a new
/// endpoint is covered the day it is added (FR-041, FR-044, FR-045). `/mcp`
/// authenticates API keys itself and runs its tools through a second copy of
/// this router built with [`AuthMode::Internal`] (ADR 0015).
pub fn router(state: AppState, auth: AuthMode) -> Router {
    let mcp = mcp_http::McpState {
        store: state.store.clone(),
        dev: matches!(auth, AuthMode::Dev),
        internal: api(state.clone(), AuthMode::Internal, None),
        oauth: state.oauth.clone(),
        // OAuth tokens on /mcp are accepted only when the authorization server is advertised
        // (so the audience, the endpoint's own URL, is known) and the API validates JWTs.
        secrets: state.secrets.clone(),
        jwt: match (&auth, &state.oauth) {
            (AuthMode::Jwt(a), Some(o)) => Some(Arc::new(a.for_audience(o.resource()))),
            _ => None,
        },
    };
    let well_known = Router::new()
        .route(
            "/.well-known/oauth-protected-resource",
            get(mcp_http::protected_resource),
        )
        .route(
            "/.well-known/oauth-protected-resource/api/v1/mcp",
            get(mcp_http::protected_resource),
        )
        .with_state(mcp.clone());
    api(state, auth, Some(mcp)).merge(well_known).layer(
        tower_http::timeout::TimeoutLayer::with_status_code(
            axum::http::StatusCode::SERVICE_UNAVAILABLE,
            REQUEST_TIMEOUT,
        ),
    )
}

fn api(state: AppState, auth: AuthMode, mcp: Option<mcp_http::McpState>) -> Router {
    let protected = Router::new()
        .route("/me/api-keys", get(keys::list).post(keys::create))
        .route("/me/api-keys/{id}", axum::routing::delete(keys::revoke))
        .route(
            "/projects",
            get(org::list_projects).post(org::create_project),
        )
        .route(
            "/projects/{id}",
            get(org::get_project)
                .patch(org::update_project)
                .delete(org::delete_project),
        )
        .route(
            "/projects/{id}/ci",
            get(cim::get).put(cim::save).delete(cim::delete),
        )
        .route("/projects/{id}/ci/sync", post(cim::sync))
        .route("/me/notifications", get(notifications::list))
        .route("/me/notifications/read", post(notifications::mark_read))
        .route("/audit", get(audit_log::list))
        .route("/audit/export", get(audit_log::export))
        .route("/projects/{id}/views", get(views::list).post(views::create))
        .route(
            "/projects/{id}/views/{item}",
            axum::routing::put(views::replace).delete(views::delete),
        )
        .route("/projects/{id}/webhooks", get(wh::list).post(wh::create))
        .route(
            "/projects/{id}/webhooks/{item}",
            get(wh::get).put(wh::replace).delete(wh::delete),
        )
        .route(
            "/projects/{id}/webhooks/{item}/rotate-secret",
            post(wh::rotate_secret),
        )
        .route("/projects/{id}/webhooks/{item}/test", post(wh::test))
        .route(
            "/projects/{id}/webhooks/{item}/deliveries",
            get(wh::deliveries),
        )
        .route(
            "/projects/{id}/tracker",
            get(trk::get).put(trk::save).delete(trk::delete),
        )
        .route("/projects/{id}/tracker/test", post(trk::test))
        .route("/projects/{id}/tracker/rotate-hook", post(trk::rotate_hook))
        .route("/projects/{id}/tracker/sync", post(trk::sync))
        .route(
            "/projects/{id}/tracker/tickets",
            get(trk::list_tickets).post(trk::create_ticket),
        )
        .route(
            "/projects/{id}/tracker/tickets/{item}",
            axum::routing::delete(trk::delete_ticket),
        )
        .route("/requirement-catalogs", get(req::list).post(req::create))
        .route(
            "/requirement-catalogs/{id}",
            get(req::get).delete(req::delete),
        )
        .route("/requirement-catalogs/{id}/import", post(req::import))
        .route("/threat-models/{id}/requirements", get(req::mapping))
        .route("/threat-models/{id}/requirements/report", get(req::report))
        .route(
            "/threat-models/{id}/requirements/{item}",
            axum::routing::put(req::set_mapping),
        )
        .route(
            "/threat-models/{id}/use-cases",
            get(uc::list).post(uc::create),
        )
        .route("/threat-models/{id}/use-cases/derive", post(uc::derive))
        .route(
            "/threat-models/{id}/use-cases/{item}",
            get(uc::get).put(uc::update).delete(uc::delete),
        )
        .route(
            "/threat-models/{id}/use-cases/{item}/misuse",
            get(uc::misuse),
        )
        .route(
            "/threat-models/{id}/drift",
            get(drift::last).post(drift::compare),
        )
        .route("/threat-models/{id}/imports/preview", post(imp::preview))
        .route("/threat-models/{id}/imports/accept", post(imp::accept))
        .route("/threat-model-templates", get(tpl::list).post(tpl::create))
        .route(
            "/threat-model-templates/{id}",
            get(tpl::get).delete(tpl::delete),
        )
        .route(
            "/threat-models/{id}/templates/{template}/instantiate",
            post(tpl::instantiate),
        )
        .route("/threat-models/{id}/linked-summaries", get(tpl::linked))
        .route("/component-types", get(at::types))
        .route("/threat-models/{id}/tasks", get(at::list))
        .route(
            "/threat-models/{id}/tasks/{rule}/{component}",
            axum::routing::put(at::dismiss).delete(at::reopen),
        )
        .route("/control-patterns", get(pat::list))
        .route("/threat-models/{id}/pattern-controls", get(pat::controls))
        .route(
            "/threat-models/{id}/components/{item}/pattern-suggestions",
            get(pat::suggestions),
        )
        .route(
            "/threat-models/{id}/components/{item}/pattern-suggestions/accept",
            post(pat::accept),
        )
        .route("/threat-models/{id}/stride-matrix", get(tmh::stride_matrix))
        .route(
            "/threat-models/{id}/stride-walkthrough",
            get(tmh::stride_walkthrough),
        )
        .route(
            "/threat-models/{id}/stride-matrix/considered",
            post(tmh::stride_considered),
        )
        .route(
            "/threat-models/{id}/stride-matrix/considered/{item}",
            axum::routing::delete(tmh::stride_not_applicable_delete),
        )
        .route(
            "/threat-models/{id}/stride-matrix/not-applicable",
            post(tmh::stride_not_applicable),
        )
        .route(
            "/threat-models/{id}/stride-matrix/not-applicable/{item}",
            axum::routing::delete(tmh::stride_not_applicable_delete),
        )
        .route("/dr/cockpit", get(dr::cockpit))
        .route(
            "/projects/{id}/dr",
            get(dr::get_service)
                .post(dr::create_plan)
                .patch(dr::update_service)
                .delete(dr::delete_plan),
        )
        .route(
            "/projects/{id}/dr/evidence",
            get(dr_evidence::list)
                .post(dr_evidence::upload)
                .layer(DefaultBodyLimit::max(EVIDENCE_BODY_LIMIT)),
        )
        .route(
            "/projects/{id}/dr/evidence/{file}",
            get(dr_evidence::download).delete(dr_evidence::delete),
        )
        .route(
            "/projects/{id}/dr/evidence-package",
            get(dr_evidence::package),
        )
        .route("/projects/{id}/dr/readiness", get(dr::readiness))
        .route("/projects/{id}/dr/audit", get(dr::audit_log))
        .route("/projects/{id}/dr/assistant", post(dr::assistant))
        .route("/dr/catalog", get(dr::catalog))
        .route(
            "/projects/{id}/dr/dependency-analysis",
            get(dr::dependency_analysis),
        )
        .route("/projects/{id}/dr/strategy-check", get(dr::strategy_check))
        .route("/projects/{id}/dr/compliance", get(dr::compliance))
        .route(
            "/projects/{id}/dr/disruption-suggestions",
            get(dr::disruption_suggestions),
        )
        .route("/projects/{id}/dr/handbook", get(dr::handbook))
        .route(
            "/projects/{id}/dr/plan-versions",
            get(dr::list_plan_versions).post(dr::approve_plan),
        )
        .route(
            "/projects/{id}/dr/plan-versions/{item}",
            get(dr::get_plan_version),
        )
        .route(
            "/projects/{id}/dr/runs",
            get(dr::list_runs).post(dr::declare_run),
        )
        .route("/projects/{id}/dr/runs/{run}", get(dr::get_run))
        .route(
            "/projects/{id}/dr/runs/{run}/steps/{step}/transition",
            post(dr::transition_step),
        )
        .route("/projects/{id}/dr/runs/{run}/close", post(dr::close_run))
        .route(
            "/projects/{id}/dr/{kind}",
            get(dr::list_items).post(dr::create_item),
        )
        .route(
            "/projects/{id}/dr/{kind}/{item}",
            get(dr::get_item)
                .put(dr::replace_item)
                .delete(dr::delete_item),
        )
        .route("/projects/{id}/tree", get(org::project_tree))
        .route("/projects/{id}/search", get(org::search))
        .route(
            "/projects/{id}/components",
            get(org::list_components).post(org::create_component),
        )
        .route(
            "/components/{id}",
            get(org::get_component)
                .patch(org::update_component)
                .delete(org::delete_component),
        )
        .route(
            "/components/{id}/features",
            get(org::list_features).post(org::create_feature),
        )
        .route(
            "/features/{id}",
            get(org::get_feature)
                .patch(org::update_feature)
                .delete(org::delete_feature),
        )
        .route("/features/{id}/move", post(org::move_feature))
        .route("/features/{id}/duplicate", post(org::duplicate_feature))
        .route("/components/{id}/duplicate", post(org::duplicate_component))
        .route(
            "/features/{id}/models",
            get(models::list_models).post(models::create_model),
        )
        .route(
            "/models/{id}",
            get(models::get_model)
                .put(models::replace_model)
                .patch(models::update_model_meta)
                .delete(models::delete_model),
        )
        .route("/models/{id}/duplicate", post(models::duplicate_model))
        .route("/models/{id}/validate", post(models::validate_model))
        .route("/models/{id}/versions", get(models::list_versions))
        .route(
            "/models/{id}/versions/compare",
            get(models::compare_versions),
        )
        .route(
            "/models/{id}/versions/{version}/restore",
            post(models::restore_version),
        )
        .route(
            "/models/{id}/states",
            get(models::list_states).post(models::add_state),
        )
        .route(
            "/states/{id}",
            get(models::get_state)
                .patch(models::update_state)
                .delete(models::delete_state),
        )
        .route(
            "/models/{id}/transitions",
            get(models::list_transitions).post(models::add_transition),
        )
        .route(
            "/transitions/{id}",
            get(models::get_transition)
                .patch(models::update_transition)
                .delete(models::delete_transition),
        )
        .route(
            "/features/{id}/test-cases",
            get(tc::list_test_cases).post(tc::create_test_case),
        )
        .route(
            "/test-cases/{id}",
            get(tc::get_test_case)
                .put(tc::replace_test_case)
                .delete(tc::delete_test_case),
        )
        .route("/test-cases/{id}/move", post(tc::move_test_case))
        .route("/test-cases/{id}/expand", post(tc::expand_test_case))
        .route(
            "/test-cases/{id}/assignments",
            get(tc::list_assignments).put(tc::replace_assignments),
        )
        .route("/states/{id}/test-cases", get(tc::state_test_cases))
        .route(
            "/states/{id}/test-cases/{tc}",
            put(tc::assign_state).delete(tc::unassign_state),
        )
        .route(
            "/transitions/{id}/test-cases",
            get(tc::transition_test_cases),
        )
        .route(
            "/transitions/{id}/test-cases/{tc}",
            put(tc::assign_transition).delete(tc::unassign_transition),
        )
        .route("/test-cases", get(tc::list_tenant_test_cases))
        .route("/test-cases/facets", get(tc::test_case_facets))
        .route("/test-cases/groups", get(tc::test_case_groups))
        .route("/models/{id}/test-cases", get(tc::model_test_cases))
        .route("/models/{id}/generate", post(tc::generate))
        .route("/models/{id}/coverage", get(tc::model_coverage))
        .route("/models/{id}/stale-tests", get(tc::stale_tests))
        .route("/models/{id}/simulate", post(tc::simulate))
        .route("/features/{id}/coverage", get(tc::feature_coverage))
        .route("/components/{id}/coverage", get(tc::component_coverage))
        .route("/projects/{id}/traceability", get(tc::traceability))
        .route(
            "/projects/{id}/test-results",
            post(results::import).layer(DefaultBodyLimit::max(IMPORT_BODY_LIMIT)),
        )
        .route("/trash/{id}/restore", post(tc::restore_deleted_test_case))
        .route("/projects/{id}/test-results/trends", get(results::trends))
        .route("/test-cases/{id}/results", get(results::history))
        .route("/projects/{id}/export", get(export::export))
        .route(
            "/projects/{id}/import",
            post(export::import).layer(DefaultBodyLimit::max(IMPORT_BODY_LIMIT)),
        )
        .route("/ai/proposals", post(ai::request_proposals))
        .route("/jobs/{id}", get(ai::get_job))
        .route("/projects/{id}/proposals", get(ai::list_proposals))
        .route("/proposals/{id}", get(ai::get_proposal))
        .route("/proposals/{id}/accept", post(ai::accept_proposal))
        .route("/proposals/{id}/reject", post(ai::reject_proposal))
        .route(
            "/projects/{id}/threat-model",
            get(tmh::get_of_project).post(tmh::create),
        )
        .route(
            "/threat-models/{id}",
            get(tmh::get).put(tmh::replace).delete(tmh::delete),
        )
        .route("/threat-models/{id}/layout", put(tmh::save_layout))
        .route("/threat-models/{id}/summary", get(tmh::summary))
        .route("/threat-models/{id}/management", get(mgmt::management))
        .route("/threat-models/{id}/attack-trees", get(atree::trees))
        .route(
            "/threat-models/{id}/comments",
            get(cmt::list).post(cmt::create),
        )
        .route(
            "/threat-models/{id}/comments/{item}",
            patch(cmt::update).delete(cmt::delete),
        )
        .route("/threat-models/{id}/release-summary", get(rel::summary))
        .route("/threat-models/{id}/changes", get(rel::changes))
        .route("/threat-models/{id}/gate", get(mgmt::gate))
        .route(
            "/threat-models/{id}/security-debt",
            get(mgmt::security_debt),
        )
        .route(
            "/threat-models/{id}/zones",
            get(tmh::zones::list).post(tmh::zones::create),
        )
        .route(
            "/threat-models/{id}/zones/{item}",
            get(tmh::zones::get)
                .put(tmh::zones::replace)
                .delete(tmh::zones::delete),
        )
        .route(
            "/threat-models/{id}/components",
            get(tmh::components::list).post(tpl::component_create),
        )
        .route(
            "/threat-models/{id}/components/{item}",
            get(tmh::components::get)
                .put(tpl::component_replace)
                .delete(tmh::components::delete),
        )
        .route(
            "/threat-models/{id}/assets",
            get(tmh::assets::list).post(tmh::assets::create),
        )
        .route(
            "/threat-models/{id}/assets/{item}",
            get(tmh::assets::get)
                .put(tmh::assets::replace)
                .delete(tmh::assets::delete),
        )
        .route(
            "/threat-models/{id}/services",
            get(tmh::services::list).post(tmh::services::create),
        )
        .route(
            "/threat-models/{id}/services/{item}",
            get(tmh::services::get)
                .put(tmh::services::replace)
                .delete(tmh::services::delete),
        )
        .route(
            "/threat-models/{id}/attack-surface",
            get(surface::attack_surface),
        )
        .route("/protocols", get(surface::protocols))
        .route(
            "/threat-models/{id}/flows",
            get(tmh::flows::list).post(tmh::flows::create),
        )
        .route(
            "/threat-models/{id}/flows/{item}",
            get(tmh::flows::get)
                .put(tmh::flows::replace)
                .delete(tmh::flows::delete),
        )
        .route(
            "/threat-models/{id}/threats",
            get(tmh::list_threats).post(tmh::create_threat),
        )
        .route(
            "/threat-models/{id}/threats/groups",
            get(tmh::threat_groups),
        )
        .route(
            "/threat-models/{id}/threats/suggest",
            post(tmh::suggest_threats),
        )
        .route(
            "/threat-models/{id}/threats/bulk-status",
            post(tmh::bulk_threat_status),
        )
        .route(
            "/threat-models/{id}/threats/{item}",
            get(tmh::get_threat)
                .put(tmh::replace_threat)
                .delete(tmh::delete_threat),
        )
        .route(
            "/threat-models/{id}/controls",
            get(tmh::controls::list).post(tmh::controls::create),
        )
        .route(
            "/threat-models/{id}/controls/{item}",
            get(tmh::controls::get)
                .put(tmh::controls::replace)
                .delete(tmh::controls::delete),
        )
        .route(
            "/threat-models/{id}/security-tests",
            get(tmh::tests::list_page).post(tmh::tests::create),
        )
        .route(
            "/threat-models/{id}/security-tests/generate",
            post(tmh::generate_tests),
        )
        .route(
            "/threat-models/{id}/security-tests/bulk-status",
            post(tmh::bulk_test_status),
        )
        .route(
            "/threat-models/{id}/security-tests/{item}",
            get(tmh::tests::get)
                .put(tmh::tests::replace)
                .delete(tmh::tests::delete),
        )
        .route(
            "/threat-models/{id}/security-tests/{item}/convert",
            post(tmh::convert_test),
        )
        .route(
            "/threat-models/{id}/security-tests/{item}/results",
            get(tmh::results).post(tmh::record_result),
        )
        .route(
            "/threat-models/{id}/security-tests/{item}/results/{result}/evidence",
            get(tmh::result_evidence).post(tmh::add_result_evidence),
        )
        .route(
            "/threat-models/{id}/controls/{item}/evidence",
            get(tmh::control_evidence).post(tmh::add_control_evidence),
        )
        .route(
            "/threat-models/{id}/ai/proposals",
            get(threat_ai::list).post(threat_ai::request),
        )
        .route(
            "/threat-models/{id}/ai/proposals/{item}",
            get(threat_ai::get),
        )
        .route(
            "/threat-models/{id}/ai/proposals/{item}/accept",
            post(threat_ai::accept),
        )
        .route(
            "/threat-models/{id}/ai/proposals/{item}/reject",
            post(threat_ai::reject),
        )
        .route(
            "/threat-models/{id}/evidence/{item}",
            axum::routing::delete(tmh::delete_evidence),
        )
        .route(
            "/threat-models/{id}/baselines",
            get(tmh::list_baselines).post(tmh::create_baseline),
        )
        .route(
            "/threat-models/{id}/baselines/{item}",
            get(tmh::get_baseline).delete(tmh::delete_baseline),
        )
        .route(
            "/threat-models/{id}/baselines/{item}/compare",
            get(tmh::compare_baseline),
        )
        .route(
            "/settings/ai",
            get(ai::get_ai_settings).put(ai::put_ai_settings),
        )
        // Order matters: the guard runs after authentication, so it can read
        // the identity, and both run before any handler.
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            audit::record,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            tenant_guard::guard,
        ))
        .layer(axum::middleware::from_fn_with_state(
            auth,
            auth::authenticate,
        ))
        // In front of authentication: lets an upload key reach its one route (ADR 0018).
        .layer(axum::middleware::from_fn_with_state(
            state.store.clone(),
            api_keys::upload_layer,
        ))
        .layer(DefaultBodyLimit::max(BODY_LIMIT))
        .with_state(state.clone());

    let mut api = Router::new()
        // Open, so a load balancer needs no token.
        .route("/health", get(org::health))
        // A tracker's webhook: the token in the path is the credential (ADR 0048).
        .route("/tracker-hooks/{project}/{token}", post(trk::hook))
        .with_state(state)
        .merge(protected);
    if let Some(mcp) = mcp {
        // Outside the JWT layers: it authenticates API keys itself.
        api = api.merge(
            Router::new()
                .route("/mcp", post(mcp_http::post).get(mcp_http::get))
                .layer(DefaultBodyLimit::max(IMPORT_BODY_LIMIT))
                .with_state(mcp),
        );
    }
    Router::new().nest("/api/v1", api)
}
