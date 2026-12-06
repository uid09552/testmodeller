//! Orchestrates AI proposal jobs (FR-030 to FR-034, NFR-003).
//!
//! The API key comes from `TM_AI_API_KEY` or `PUT /settings/ai` and is held in memory only.
//! Prompt and response content are never logged.

use std::sync::Arc;

use axum::http::StatusCode;
use chrono::Utc;
use tm_ai::{
    AnthropicProvider, LlmProvider, OpenAiCompatibleProvider, PromptRequest, ProposalContent,
    ProposalContext, PROMPT_VERSION,
};
use tm_domain::{AiProvider, AiSettings, Job, JobStatus, Proposal, ProposalKind, ProposalStatus};
use tm_storage::{Acceptance, Store, TestCaseFilter};
use tokio::sync::RwLock;
use uuid::Uuid;

use crate::dto::{
    ElementsPayload, FeatureDescriptionPayload, ModelInput, TestCaseInput, TestDataPayload,
};
use crate::error::{ApiError, ApiResult};
use crate::secrets::SecretStore;

/// Default output token budget when none is configured.
const DEFAULT_MAX_TOKENS: u32 = 16_000;
/// Default number of proposals.
const DEFAULT_COUNT: u32 = 3;
/// Upper bound on existing test case names sent as context.
const MAX_CONTEXT_TEST_CASES: i64 = 100;
/// Most existing tags put into a prompt.
const MAX_CONTEXT_TAGS: usize = 50;

/// Shared AI state.
pub struct AiService {
    store: Store,
    http: reqwest::Client,
    /// Working copy of the provider key, so a request does not decrypt.
    api_key: RwLock<Option<String>>,
    /// Seals the key for the database.
    secrets: Arc<SecretStore>,
    /// Whether the key came from `TM_AI_API_KEY`: the server cannot drop it
    /// when the endpoint changes, so it refuses the change instead.
    key_from_env: std::sync::atomic::AtomicBool,
    /// Recent requests per rate-limited scope: a project for feature jobs, a
    /// threat model (one per project) for the threat model assistant.
    requests: std::sync::Mutex<
        std::collections::HashMap<Uuid, std::collections::VecDeque<std::time::Instant>>,
    >,
    /// Running jobs per tenant, capped at [`MAX_RUNNING_JOBS_PER_TENANT`].
    job_slots: std::sync::Mutex<std::collections::HashMap<String, Arc<tokio::sync::Semaphore>>>,
}

/// AI requests one project (or threat model) may make per [`RATE_WINDOW`].
const REQUESTS_PER_WINDOW: usize = 10;
/// The rate limit window.
const RATE_WINDOW: std::time::Duration = std::time::Duration::from_secs(60);
/// AI jobs one tenant may have running at once.
const MAX_RUNNING_JOBS_PER_TENANT: usize = 4;

/// Everything a background job needs.
struct JobSpec {
    job_id: Uuid,
    kind: ProposalKind,
    request: PromptRequest,
    max_tokens: u32,
    project_id: Uuid,
    feature_id: Uuid,
    model_id: Option<Uuid>,
}

/// Validated proposal request.
pub struct ProposalJobRequest {
    /// Kind.
    pub kind: ProposalKind,
    /// Feature context.
    pub feature_id: Uuid,
    /// Model context.
    pub model_id: Option<Uuid>,
    /// User instruction.
    pub prompt: Option<String>,
    /// Number of proposals.
    pub count: Option<u32>,
}

impl AiService {
    /// Creates the service with an optional initial API key.
    pub fn new(store: Store, api_key: Option<String>, secrets: Arc<SecretStore>) -> Self {
        let api_key = api_key.filter(|k| !k.is_empty());
        Self {
            store,
            http: reqwest::Client::builder()
                .timeout(std::time::Duration::from_secs(600))
                .build()
                .unwrap_or_default(),
            key_from_env: std::sync::atomic::AtomicBool::new(api_key.is_some()),
            api_key: RwLock::new(api_key),
            secrets,
            requests: std::sync::Mutex::default(),
            job_slots: std::sync::Mutex::default(),
        }
    }

    /// Loads the stored provider key, so a restart does not lose it.
    ///
    /// `TM_AI_API_KEY` wins when both are set: an operator passing a key
    /// explicitly means it, and it is the way to recover from a rotated
    /// `TM_SECRET_KEY`.
    pub async fn load_persisted_key(&self) {
        if self.api_key.read().await.is_some() {
            tracing::info!("using the API key from the environment, not the stored one");
            return;
        }
        let stored = match self.store.get_ai_secret().await {
            Ok(Some(v)) => v,
            Ok(None) => return,
            Err(e) => {
                tracing::error!(error = %e, "cannot read the stored AI key");
                return;
            }
        };
        match self.secrets.open(&stored.0, &stored.1) {
            Ok(key) => {
                *self.api_key.write().await = Some(key);
                tracing::info!("loaded the stored AI provider key");
            }
            // Never fatal: the server runs fine without AI, and the user can
            // set the key again.
            Err(e) => tracing::error!(error = %e, "cannot use the stored AI key"),
        }
    }

    /// Whether an API key is configured.
    pub async fn secret_configured(&self) -> bool {
        self.api_key.read().await.is_some()
    }

    /// Replaces the API key; an empty string clears it.
    ///
    /// Always persisted, encrypted, so it survives a restart. The key is never
    /// logged, here or anywhere else.
    pub async fn set_api_key(&self, key: String) -> ApiResult<()> {
        let key = Some(key).filter(|k| !k.is_empty());
        let sealed = match &key {
            Some(k) => Some(self.secrets.seal(k).map_err(|e| {
                tracing::error!(error = %e, "cannot seal the AI key");
                ApiError::new(
                    StatusCode::INTERNAL_SERVER_ERROR,
                    "cannot store the API key securely",
                )
            })?),
            None => None,
        };
        // Persisted before the working copy is swapped: if the write fails the
        // caller is told, rather than getting a key that works until restart.
        self.store
            .put_ai_secret(sealed.as_ref().map(|(n, c)| (n.as_slice(), c.as_slice())))
            .await?;
        *self.api_key.write().await = key;
        // Whatever is in use now was set here, not by the environment.
        self.key_from_env
            .store(false, std::sync::atomic::Ordering::Relaxed);
        Ok(())
    }

    /// Saves provider settings, never letting the stored key follow a change
    /// of endpoint.
    ///
    /// The key belongs to the endpoint it was entered for. When the provider or
    /// base URL changes and the request brings no key of its own, a stored key
    /// is dropped, so a changed URL cannot receive it. A key from
    /// `TM_AI_API_KEY` cannot be dropped, so such a change is refused.
    pub async fn save_settings(
        &self,
        settings: &AiSettings,
        api_key: Option<String>,
    ) -> ApiResult<AiSettings> {
        let current = self.store.get_ai_settings().await?;
        let moved = current.provider != settings.provider || current.base_url != settings.base_url;
        let env_key = self.key_from_env.load(std::sync::atomic::Ordering::Relaxed);
        if moved && api_key.is_none() && env_key && self.secret_configured().await {
            return Err(ApiError::bad_request(
                "the provider key comes from TM_AI_API_KEY and cannot follow a new provider or \
                 base URL; change them in the environment, or send apiKey with the new endpoint",
            ));
        }
        let saved = self.store.put_ai_settings(settings).await?;
        match api_key {
            Some(key) => self.set_api_key(key).await?,
            None if moved && self.secret_configured().await => {
                tracing::info!("provider endpoint changed; dropped the stored API key");
                self.set_api_key(String::new()).await?;
            }
            None => {}
        }
        Ok(saved)
    }

    /// Counts a request against `scope`'s rate limit (`what` names it in the
    /// error), answering 429 once it is used up.
    fn check_rate(&self, scope: Uuid, what: &str) -> ApiResult<()> {
        let now = std::time::Instant::now();
        let mut all = self
            .requests
            .lock()
            .map_err(|_| ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "rate limiter failed"))?;
        let q = all.entry(scope).or_default();
        while q
            .front()
            .is_some_and(|t| now.duration_since(*t) > RATE_WINDOW)
        {
            q.pop_front();
        }
        if q.len() >= REQUESTS_PER_WINDOW {
            return Err(ApiError::new(
                StatusCode::TOO_MANY_REQUESTS,
                format!("too many AI requests for this {what}; try again in a minute"),
            ));
        }
        q.push_back(now);
        Ok(())
    }

    /// Takes one of `tenant`'s running-job slots, answering 429 when all are
    /// in use. The slot is released when the returned permit is dropped.
    fn take_job_slot(&self, tenant: &str) -> ApiResult<tokio::sync::OwnedSemaphorePermit> {
        let slots = {
            let mut all = self.job_slots.lock().map_err(|_| {
                ApiError::new(StatusCode::INTERNAL_SERVER_ERROR, "job limiter failed")
            })?;
            Arc::clone(all.entry(tenant.to_owned()).or_insert_with(|| {
                Arc::new(tokio::sync::Semaphore::new(MAX_RUNNING_JOBS_PER_TENANT))
            }))
        };
        slots.try_acquire_owned().map_err(|_| {
            ApiError::new(
                StatusCode::TOO_MANY_REQUESTS,
                format!(
                    "{MAX_RUNNING_JOBS_PER_TENANT} AI jobs are already running; \
                     try again when one has finished"
                ),
            )
        })
    }

    async fn provider(&self, settings: &AiSettings) -> Option<Box<dyn LlmProvider>> {
        let key = self.api_key.read().await.clone();
        let base = settings.base_url.as_deref();
        let model = settings.model.as_deref();
        match settings.provider {
            AiProvider::None => None,
            AiProvider::Anthropic => Some(Box::new(AnthropicProvider::new(
                self.http.clone(),
                base,
                key?,
                model,
            ))),
            AiProvider::OpenAiCompatible | AiProvider::Local => Some(Box::new(
                OpenAiCompatibleProvider::new(self.http.clone(), base?, key, model?),
            )),
        }
    }

    /// Validates the request, creates a job and runs it in the background.
    ///
    /// The job is stamped with `tenant` so `GET /jobs/{id}` can be scoped to
    /// it (FR-044).
    pub async fn start_job(
        self: &Arc<Self>,
        tenant: &str,
        req: ProposalJobRequest,
    ) -> ApiResult<Job> {
        let feature = self.store.get_feature(req.feature_id).await?;
        let project_id = self.store.feature_project_id(req.feature_id).await?;
        let model = match req.model_id {
            Some(id) => {
                let m = self.store.get_model(id).await?;
                if m.summary.feature_id != feature.audit.id {
                    return Err(ApiError::unprocessable(
                        "model does not belong to the feature",
                    ));
                }
                Some(m)
            }
            None => None,
        };
        if matches!(
            req.kind,
            ProposalKind::StatesAndTransitions | ProposalKind::TestData
        ) && model.is_none()
        {
            return Err(ApiError::unprocessable(
                "modelId is required for states-and-transitions and test-data proposals",
            ));
        }
        let settings = self.store.get_ai_settings().await?;
        let Some(provider) = self.provider(&settings).await else {
            return Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "no AI provider configured; see PUT /settings/ai",
            ));
        };
        let existing = self
            .store
            .list_test_cases(
                req.feature_id,
                TestCaseFilter {
                    model_id: req.model_id,
                    ..Default::default()
                },
                tm_storage::PageRequest {
                    limit: MAX_CONTEXT_TEST_CASES,
                    after: None,
                },
            )
            .await?;
        let request = PromptRequest {
            context: ProposalContext {
                feature_name: feature.name.clone(),
                feature_description: feature.description.clone(),
                scenario_description: feature.scenario_description.clone(),
                model: model
                    .as_ref()
                    .map(|m| (m.summary.name.clone(), m.graph.clone())),
                existing_test_cases: existing.items.iter().map(|t| t.data.name.clone()).collect(),
                existing_tags: context_tags(
                    &feature.tags,
                    existing.items.iter().flat_map(|t| t.data.tags.iter()),
                ),
            },
            prompt: req.prompt,
            count: req.count.unwrap_or(DEFAULT_COUNT),
        };
        let max_tokens = settings
            .max_tokens_per_request
            .and_then(|t| u32::try_from(t).ok())
            .filter(|t| *t > 0)
            .unwrap_or(DEFAULT_MAX_TOKENS);

        self.check_rate(project_id, "project")?;
        let slot = self.take_job_slot(tenant)?;
        let job = self.store.create_job(tenant).await?;
        let spec = JobSpec {
            job_id: job.id,
            kind: req.kind,
            request,
            max_tokens,
            project_id,
            feature_id: req.feature_id,
            model_id: req.model_id,
        };
        let service = Arc::clone(self);
        tokio::spawn(async move {
            service.run_job(spec, provider).await;
            drop(slot);
        });
        Ok(job)
    }

    async fn run_job(&self, spec: JobSpec, provider: Box<dyn LlmProvider>) {
        let JobSpec {
            job_id,
            kind,
            request,
            max_tokens,
            project_id,
            feature_id,
            model_id,
        } = spec;
        tracing::info!(%job_id, kind = kind.as_str(), prompt_version = PROMPT_VERSION, "AI job started");
        self.mark_running(job_id).await;
        let outcome =
            tm_ai::generate_proposals(provider.as_ref(), kind, &request, max_tokens).await;
        let result = match outcome {
            Ok(drafts) => {
                let proposals: Vec<Proposal> = drafts
                    .into_iter()
                    .map(|draft| Proposal {
                        id: Uuid::new_v4(),
                        project_id,
                        feature_id: Some(feature_id),
                        model_id,
                        kind,
                        status: ProposalStatus::Pending,
                        payload: payload_of(&draft.content),
                        rationale: draft.rationale,
                        source: Some(provider.model_id()),
                        resulting_entity_id: None,
                        created_at: Utc::now(),
                    })
                    .collect();
                self.store
                    .insert_proposals(&proposals)
                    .await
                    .map_err(|e| e.to_string())
            }
            Err(e) => Err(e.to_string()),
        };
        self.record_outcome(
            job_id,
            "AI job",
            kind.as_str(),
            &provider.model_id(),
            None,
            &result,
        )
        .await;
    }
}

/// Serializes validated content in the shape of the target entity input.
/// The tags the feature and its test cases already use, first spelling wins, so a proposal
/// reuses the team's vocabulary instead of inventing near-duplicates (ADR 0046).
fn context_tags<'a>(
    feature_tags: &'a [String],
    test_case_tags: impl Iterator<Item = &'a String>,
) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for tag in feature_tags.iter().chain(test_case_tags) {
        if out.len() >= MAX_CONTEXT_TAGS {
            break;
        }
        if !out.iter().any(|o| o.to_lowercase() == tag.to_lowercase()) {
            out.push(tag.clone());
        }
    }
    out
}

fn payload_of(content: &ProposalContent) -> serde_json::Value {
    let value = match content {
        ProposalContent::Model {
            name,
            description,
            graph,
        } => serde_json::to_value(ModelInput::from_graph(name, description.as_deref(), graph)),
        ProposalContent::Elements {
            states,
            transitions,
        } => serde_json::to_value(ElementsPayload {
            states: states.iter().map(Into::into).collect(),
            transitions: transitions.iter().map(Into::into).collect(),
        }),
        ProposalContent::TestCase(data) => serde_json::to_value(TestCaseInput::from_data(data)),
        ProposalContent::TestData(variables) => serde_json::to_value(TestDataPayload {
            variables: variables.clone(),
        }),
        ProposalContent::FeatureDescription(text) => {
            serde_json::to_value(FeatureDescriptionPayload {
                scenario_description: text.clone(),
            })
        }
    };
    value.unwrap_or(serde_json::Value::Null)
}

fn parse_payload<T: serde::de::DeserializeOwned>(payload: &serde_json::Value) -> ApiResult<T> {
    serde_json::from_value(payload.clone()).map_err(|e| {
        ApiError::unprocessable(format!("payload does not match the proposal kind: {e}"))
    })
}

/// Converts a (possibly edited) payload into the entity change to apply on acceptance.
pub fn acceptance_for(proposal: &Proposal, payload: &serde_json::Value) -> ApiResult<Acceptance> {
    let feature_id = proposal
        .feature_id
        .ok_or_else(|| ApiError::unprocessable("the proposal's feature no longer exists"))?;
    match proposal.kind {
        ProposalKind::Model => {
            let input: ModelInput = parse_payload(payload)?;
            let (name, meta, graph) = input.into_parts()?;
            let issues = tm_domain::validate(&graph);
            if tm_domain::validation::has_errors(&issues) {
                return Err(
                    ApiError::unprocessable("proposed model is invalid").with_errors(
                        issues
                            .iter()
                            .map(|i| crate::error::FieldError {
                                field: i.code.into(),
                                message: i.message.clone(),
                            })
                            .collect(),
                    ),
                );
            }
            Ok(Acceptance::CreateModel {
                feature_id,
                name,
                description: meta.description,
                graph,
            })
        }
        ProposalKind::StatesAndTransitions => {
            let model_id = proposal
                .model_id
                .ok_or_else(|| ApiError::unprocessable("the proposal's model no longer exists"))?;
            let input: ElementsPayload = parse_payload(payload)?;
            let graph = ModelInput::graph(Vec::new(), input.states, input.transitions)?;
            Ok(Acceptance::AddToModel {
                model_id,
                states: graph.states,
                transitions: graph.transitions,
            })
        }
        ProposalKind::TestCases => {
            let input: TestCaseInput = parse_payload(payload)?;
            let (data, _) = input.into_parts()?;
            Ok(Acceptance::CreateTestCase {
                feature_id,
                data,
                model_id: proposal.model_id,
            })
        }
        ProposalKind::TestData => {
            let model_id = proposal
                .model_id
                .ok_or_else(|| ApiError::unprocessable("the proposal's model no longer exists"))?;
            let input: TestDataPayload = parse_payload(payload)?;
            Ok(Acceptance::SetPartitions {
                model_id,
                variables: input.variables,
            })
        }
        ProposalKind::FeatureDescription => {
            let input: FeatureDescriptionPayload = parse_payload(payload)?;
            Ok(Acceptance::SetScenarioDescription {
                feature_id,
                text: input.scenario_description,
            })
        }
    }
}

// ---------------------------------------------------------------------------
// Threat model assistant (ADR 0013)
// ---------------------------------------------------------------------------

/// Validated threat model proposal request.
pub struct TmJobRequest {
    /// What to propose.
    pub kind: tm_ai::tm::TmKind,
    /// User instruction.
    pub prompt: Option<String>,
    /// Entities the request is about.
    pub target_ids: Vec<Uuid>,
    /// Number of proposals.
    pub count: Option<u32>,
}

/// The context a request would send, and where it would go.
pub struct TmPreview {
    /// The rendered context.
    pub context: tm_ai::tm::RenderedContext,
    /// Configured provider.
    pub provider: String,
    /// Host of the provider endpoint.
    pub endpoint_host: Option<String>,
}

fn context_input(agg: &tm_storage::ThreatModelAggregate) -> tm_ai::tm::TmContextInput<'_> {
    tm_ai::tm::TmContextInput {
        model: &agg.model.fields,
        method: agg.model.method,
        thresholds: &agg.model.thresholds,
        arch: &agg.arch,
        threats: &agg.threats,
        controls: &agg.controls,
        tests: &agg.tests,
    }
}

/// Host part of an http(s) URL.
fn host_of(url: &str) -> Option<String> {
    let rest = url.split_once("://")?.1;
    let host = rest.split(['/', '?', '#']).next()?;
    let host = host.rsplit('@').next()?;
    (!host.is_empty()).then(|| host.to_owned())
}

/// Every entity id of the threat model, for checking request targets.
fn all_ids(agg: &tm_storage::ThreatModelAggregate) -> std::collections::HashSet<Uuid> {
    let mut ids = std::collections::HashSet::new();
    ids.extend(agg.arch.zones.iter().map(|x| x.audit.id));
    ids.extend(agg.arch.components.iter().map(|x| x.audit.id));
    ids.extend(agg.arch.assets.iter().map(|x| x.audit.id));
    ids.extend(agg.arch.flows.iter().map(|x| x.audit.id));
    ids.extend(agg.threats.iter().map(|x| x.audit.id));
    ids.extend(agg.controls.iter().map(|x| x.audit.id));
    ids.extend(agg.tests.iter().map(|x| x.audit.id));
    ids
}

impl AiService {
    /// The context a request of `kind` would send; no provider is called.
    pub async fn preview_tm_context(
        &self,
        threat_model: Uuid,
        kind: tm_ai::tm::TmKind,
        targets: &[Uuid],
    ) -> ApiResult<TmPreview> {
        let agg = self.store.load_threat_model(threat_model).await?;
        let settings = self.store.get_ai_settings().await?;
        Ok(TmPreview {
            context: tm_ai::tm::render(kind, &context_input(&agg), targets),
            provider: settings.provider.to_string(),
            endpoint_host: settings.base_url.as_deref().and_then(host_of),
        })
    }

    /// Validates a threat model request, creates a job and runs it in the background.
    pub async fn start_tm_job(
        self: &Arc<Self>,
        tenant: &str,
        threat_model: Uuid,
        req: TmJobRequest,
    ) -> ApiResult<Job> {
        let agg = self.store.load_threat_model(threat_model).await?;
        if !agg.model.fields.ai_enabled {
            return Err(ApiError::new(
                StatusCode::CONFLICT,
                "AI assistance is not enabled for this threat model; an editor can enable it in the workspace",
            ));
        }
        let settings = self.store.get_ai_settings().await?;
        let Some(provider) = self.provider(&settings).await else {
            return Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "no AI provider configured; see Settings",
            ));
        };
        let known = all_ids(&agg);
        if let Some(id) = req.target_ids.iter().find(|id| !known.contains(id)) {
            return Err(ApiError::unprocessable(format!(
                "targetIds: {id} is not in this threat model"
            )));
        }
        self.check_rate(threat_model, "threat model")?;
        let slot = self.take_job_slot(tenant)?;
        let max_tokens = settings
            .max_tokens_per_request
            .and_then(|t| u32::try_from(t).ok())
            .filter(|t| *t > 0)
            .unwrap_or(DEFAULT_MAX_TOKENS);
        let job = self.store.create_job(tenant).await?;
        let service = Arc::clone(self);
        let job_id = job.id;
        tokio::spawn(async move {
            service
                .run_tm_job(job_id, threat_model, agg, req, max_tokens, provider)
                .await;
            drop(slot);
        });
        Ok(job)
    }

    async fn run_tm_job(
        &self,
        job_id: Uuid,
        threat_model: Uuid,
        agg: tm_storage::ThreatModelAggregate,
        req: TmJobRequest,
        max_tokens: u32,
        provider: Box<dyn LlmProvider>,
    ) {
        tracing::info!(%job_id, kind = req.kind.as_str(), prompt_version = tm_ai::tm::TM_PROMPT_VERSION, "threat model AI job started");
        self.mark_running(job_id).await;
        let model_id = provider.model_id();
        let request = tm_ai::tm::TmRequest {
            kind: req.kind,
            context: context_input(&agg),
            prompt: req.prompt.as_deref(),
            targets: &req.target_ids,
            count: req.count.unwrap_or(5),
        };
        let (system_len, user_len) = {
            let (s, u, _) = tm_ai::tm::render_prompt(&request);
            (s.len(), u.len())
        };
        let outcome =
            tm_ai::tm::generate_tm_proposals(provider.as_ref(), &request, max_tokens).await;
        let result = match outcome {
            Ok(drafts) => {
                let items: Vec<tm_storage::NewTmProposal> = drafts
                    .into_iter()
                    .map(|d| tm_storage::NewTmProposal {
                        kind: req.kind.as_str().to_owned(),
                        payload: d.payload.to_json(),
                        rationale: d.rationale,
                        source: Some(model_id.clone()),
                        prompt_version: Some(tm_ai::tm::TM_PROMPT_VERSION.to_owned()),
                        target_ids: req.target_ids.clone(),
                    })
                    .collect();
                self.store
                    .create_tm_proposals(threat_model, items)
                    .await
                    .map(|rows| rows.into_iter().map(|r| r.id).collect::<Vec<_>>())
                    .map_err(|e| e.to_string())
            }
            Err(e) => Err(e.to_string()),
        };
        self.record_outcome(
            job_id,
            "threat model AI job",
            req.kind.as_str(),
            &model_id,
            Some((system_len, user_len)),
            &result,
        )
        .await;
    }
}

impl AiService {
    async fn mark_running(&self, job_id: Uuid) {
        if let Err(e) = self
            .store
            .update_job(job_id, JobStatus::Running, &[], None)
            .await
        {
            tracing::error!(%job_id, error = %e, "cannot mark job running");
        }
    }

    /// Stores a job's result and logs the outcome, the same way for every kind of job.
    ///
    /// Sizes and outcome only: the failure reason goes to the user through the job; it can
    /// quote names from the model or prompt, so it is never logged (07-ai-integration.md).
    async fn record_outcome(
        &self,
        job_id: Uuid,
        label: &str,
        kind: &str,
        model: &str,
        sizes: Option<(usize, usize)>,
        result: &Result<Vec<Uuid>, String>,
    ) {
        let (system_len, user_len) = sizes.unwrap_or_default();
        let update = match result {
            Ok(ids) => {
                tracing::info!(%job_id, kind, model, system_len, user_len, proposals = ids.len(), "{label} succeeded");
                self.store
                    .update_job(job_id, JobStatus::Succeeded, ids, None)
                    .await
            }
            Err(msg) => {
                tracing::warn!(%job_id, kind, model, system_len, user_len, "{label} failed");
                self.store
                    .update_job(job_id, JobStatus::Failed, &[], Some(msg))
                    .await
            }
        };
        if let Err(e) = update {
            tracing::error!(%job_id, error = %e, "cannot record job result");
        }
    }
}

impl AiService {
    /// Asks the provider for drafts for one stage of the disaster recovery guide.
    ///
    /// Nothing is stored: the drafts go back to the caller, who creates the accepted ones through
    /// the normal item API (AGENTS.md rule 8). Rate limited per project and capped per tenant like
    /// the other assistants.
    pub async fn suggest_dr(
        &self,
        tenant: &str,
        project: Uuid,
        req: &tm_ai::dr::DrRequest<'_>,
    ) -> ApiResult<(Vec<tm_ai::dr::DrDraft>, String)> {
        let settings = self.store.get_ai_settings().await?;
        let Some(provider) = self.provider(&settings).await else {
            return Err(ApiError::new(
                StatusCode::SERVICE_UNAVAILABLE,
                "no AI provider configured; see Settings",
            ));
        };
        self.check_rate(project, "project")?;
        let _slot = self.take_job_slot(tenant)?;
        let max_tokens = settings
            .max_tokens_per_request
            .and_then(|t| u32::try_from(t).ok())
            .filter(|t| *t > 0)
            .unwrap_or(DEFAULT_MAX_TOKENS);
        let model = provider.model_id();
        tracing::info!(
            kind = req.kind,
            stage = req.stage,
            prompt_version = tm_ai::dr::DR_PROMPT_VERSION,
            "disaster recovery AI request"
        );
        match tm_ai::dr::generate_dr_proposals(provider.as_ref(), req, max_tokens).await {
            Ok(drafts) => Ok((drafts, model)),
            Err(e) => {
                // Sizes and outcome only; the reason can quote names from the model or the plan.
                tracing::warn!(kind = req.kind, "disaster recovery AI request failed");
                Err(ApiError::new(StatusCode::BAD_GATEWAY, e.to_string()))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn context_tags_merge_feature_and_test_case_tags_ignoring_case() {
        let feature = vec!["Payments".to_owned(), "smoke".to_owned()];
        let cases = [
            vec!["payments".to_owned(), "nightly".to_owned()],
            vec!["SMOKE".to_owned()],
        ];
        let got = context_tags(&feature, cases.iter().flatten());
        assert_eq!(got, vec!["Payments", "smoke", "nightly"]);
    }

    #[test]
    fn context_tags_are_capped() {
        let many: Vec<String> = (0..MAX_CONTEXT_TAGS + 20)
            .map(|i| format!("t{i}"))
            .collect();
        assert_eq!(
            context_tags(&many, std::iter::empty()).len(),
            MAX_CONTEXT_TAGS
        );
    }
}
