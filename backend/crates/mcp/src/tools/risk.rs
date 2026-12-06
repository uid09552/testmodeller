//! Tools for the threat risk analysis (TRA) and disaster recovery (DR).
//!
//! Like the others they are aggregates of REST operations run as the key's tenant and role. They leave out what stays a
//! person's decision: approving a plan version, declaring or moving a recovery run, deleting a plan or a threat model,
//! and the AI drafting endpoints (the MCP client is the AI). See docs/specification/05-api.md#mcp-tools.

use serde_json::{json, Map, Value};
use uuid::Uuid;

use super::{
    all_pages, array, choice, detail_prop, full, get, id, id_prop, limit, limit_prop, opt_str,
    pick, send, string, uuid_of, Args, Fail, Out, Tool,
};
use crate::{ApiRequest, Backend, Method};

/// Collections of a threat model that can be listed.
const TRA_LISTS: &[&str] = &[
    "zones",
    "components",
    "assets",
    "flows",
    "threats",
    "controls",
    "security-tests",
    "baselines",
];
/// Collections whose items can be created, changed and deleted here (baselines are snapshots).
const TRA_ITEMS: &[&str] = &[
    "zones",
    "components",
    "assets",
    "flows",
    "threats",
    "controls",
    "security-tests",
];
/// The collections the server pages (ADR 0027).
const TRA_PAGED: &[&str] = &["threats", "controls", "security-tests"];
/// Item kinds of a disaster recovery plan (runs, plan versions and the diagram have their own routes).
const DR_KINDS: &[&str] = &[
    "elements",
    "dependencies",
    "business-impacts",
    "disruptions",
    "strategies",
    "runbooks",
    "tests",
    "action-items",
    "roles",
    "communication-rules",
];
/// The analyses a plan offers.
const DR_ANALYSES: &[&str] = &[
    "readiness",
    "dependency-analysis",
    "strategy-check",
    "compliance",
    "disruption-suggestions",
];

fn project_prop() -> Value {
    id_prop("Project (the IT service)")
}

fn enum_prop(values: &[&str], what: &str) -> Value {
    json!({ "enum": values, "description": what })
}

pub(super) const TOOLS: &[Tool] = &[
    // ── threat risk analysis ────────────────────────────────────────────────
    Tool {
        name: "tm_tra_create",
        title: "Create the threat model",
        description: "Creates the threat model (threat risk analysis) of a project that has none; 409 when it has one. \
            Name defaults to \"<project> threat model\".",
        read_only: false,
        destructive: false,
        idempotent: false,
        schema: || {
            json!({ "type": "object", "required": ["projectId"], "properties": {
                "projectId": project_prop(), "name": { "type": "string" }, "scope": { "type": "string" },
                "objectives": { "type": "string" }, "assumptions": { "type": "string" }, "exclusions": { "type": "string" } } })
        },
        output: || json!({ "type": "object", "required": ["threatModel"], "properties": { "threatModel": { "type": "object" } } }),
    },
    Tool {
        name: "tm_tra_summary",
        title: "Summarise the threat model",
        description: "The threat model of a project and its summary: counts, threats by status and level, matrices, \
            threats without controls, completeness findings, expiring acceptances.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || {
            json!({ "type": "object", "required": ["threatModel", "summary"], "properties": {
                "threatModel": { "type": "object" }, "summary": { "type": "object" } } })
        },
    },
    Tool {
        name: "tm_tra_get_stride_matrix",
        title: "Get the STRIDE matrix",
        description: "The STRIDE-per-element matrix of a project's threat model: every component and data flow against the \
            categories that apply to it, each cell not-considered, candidate, open, mitigated, considered or not-applicable, \
            with the threats of the cell and the coverage. Use it to find cells without a threat; the `method` of the threat \
            model says whether it is reviewed with STRIDE or the risk analysis.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || {
            json!({ "type": "object", "required": ["method", "matrix"], "properties": {
                "method": { "type": "string" }, "matrix": { "type": "object" } } })
        },
    },
    Tool {
        name: "tm_tra_get_requirements",
        title: "Get the requirements report",
        description: "How the threat model stands against the requirement catalogues and benchmarks of the tenant (OWASP ASVS, \
            PCI DSS, CIS, own lists): per catalogue the items by status and the gaps, that is the items without a \
            verified control. Read only; catalogues are managed in the app.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || json!({ "type": "object", "required": ["catalogs"], "properties": { "catalogs": { "type": "array" } } }),
    },
    Tool {
        name: "tm_tra_set_stride_cell_not_applicable",
        title: "Mark a STRIDE cell as not applicable",
        description: "Records that a STRIDE category does not apply to a component or flow, with the reason. A second call for \
            the same cell replaces the decision. Use `remove` with the `decisionId` from the matrix to take a decision back.",
        read_only: false,
        destructive: false,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId"], "properties": {
                "projectId": project_prop(),
                "kind": enum_prop(&["component", "flow"], "What the cell belongs to"),
                "targetId": id_prop("Component or flow"),
                "category": enum_prop(&["spoofing", "tampering", "repudiation", "information-disclosure", "denial-of-service", "elevation-of-privilege"], "STRIDE category"),
                "reason": { "type": "string", "description": "Why the category does not apply (required)" },
                "remove": { "type": "string", "description": "Id of a decision to take back instead" } } })
        },
        output: || json!({ "type": "object", "properties": { "decisionId": { "type": "string" }, "removed": { "type": "boolean" } } }),
    },
    Tool {
        name: "tm_tra_list",
        title: "List threat model items",
        description: "Zones, components, assets, flows, threats, controls, security tests or baselines of a project's threat model.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "collection"], "properties": {
                "projectId": project_prop(), "collection": enum_prop(TRA_LISTS, "What to list"),
                "limit": limit_prop(), "detail": detail_prop() } })
        },
        output: || {
            json!({ "type": "object", "required": ["collection", "items"], "properties": {
                "collection": { "type": "string" }, "items": { "type": "array" }, "truncated": { "type": "boolean" } } })
        },
    },
    Tool {
        name: "tm_tra_save_item",
        title: "Create or change a threat model item",
        description: "Creates an item (`item` is its input, see the threat model schemas), or with `itemId` changes the given fields of \
            an existing one (the rest is kept). Computed fields are ignored. Use `tm_tra_suggest_threats` for rule-based threats.",
        read_only: false,
        destructive: true,
        idempotent: false,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "collection", "item"], "properties": {
                "projectId": project_prop(), "collection": enum_prop(TRA_ITEMS, "Where the item lives"),
                "itemId": id_prop("Item to change; omit to create"),
                "item": { "type": "object", "description": "The item's input fields (all of them to create; the ones to change with itemId)" } } })
        },
        output: || json!({ "type": "object", "required": ["item", "created"], "properties": { "item": { "type": "object" }, "created": { "type": "boolean" } } }),
    },
    Tool {
        name: "tm_tra_delete_item",
        title: "Delete a threat model item",
        description: "Deletes a zone, component, asset, flow, threat, control or security test, and what hangs on it as the API does.",
        read_only: false,
        destructive: true,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "collection", "itemId"], "properties": {
                "projectId": project_prop(), "collection": enum_prop(TRA_ITEMS, "Where the item lives"),
                "itemId": id_prop("Item to delete") } })
        },
        output: || json!({ "type": "object", "required": ["deleted"], "properties": { "deleted": { "type": "string" } } }),
    },
    Tool {
        name: "tm_tra_suggest_threats",
        title: "Suggest threats by the STRIDE rules",
        description: "Applies the rule set to the architecture and creates candidate threats for new matches (status `candidate`); \
            matches that already have a threat are skipped.",
        read_only: false,
        destructive: false,
        idempotent: false,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || {
            json!({ "type": "object", "required": ["created", "skipped"], "properties": {
                "rulesetVersion": { "type": "integer" }, "created": { "type": "array" }, "skipped": { "type": "integer" } } })
        },
    },
    Tool {
        name: "tm_tra_set_threat_status",
        title: "Confirm or dismiss threats",
        description: "Sets several threats to `open` (confirm a candidate) or `dismissed` (a reason is required).",
        read_only: false,
        destructive: true,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "threatIds", "status"], "properties": {
                "projectId": project_prop(),
                "threatIds": { "type": "array", "minItems": 1, "items": id_prop("Threat") },
                "status": enum_prop(&["open", "dismissed"], "New status"),
                "reason": { "type": "string", "description": "Why; required for dismissed" } } })
        },
        output: || json!({ "type": "object", "required": ["threats"], "properties": { "threats": { "type": "array" } } }),
    },
    // ── disaster recovery ───────────────────────────────────────────────────
    Tool {
        name: "tm_dr_list_plans",
        title: "List disaster recovery plans",
        description: "The projects of the tenant that have a disaster recovery plan, with readiness score and open gaps.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || json!({ "type": "object", "properties": {} }),
        output: || json!({ "type": "object", "required": ["services"], "properties": { "services": { "type": "array" } } }),
    },
    Tool {
        name: "tm_dr_create_plan",
        title: "Create a disaster recovery plan",
        description: "Creates the plan of a project at the defaults (version 1); 409 when it has one. A plan is never made by writing to it.",
        read_only: false,
        destructive: false,
        idempotent: false,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || json!({ "type": "object", "required": ["plan"], "properties": { "plan": { "type": "object" } } }),
    },
    Tool {
        name: "tm_dr_get_plan",
        title: "Get a disaster recovery plan",
        description: "The plan of a project: owner, criticality and objectives, the readiness score with its gaps, and how many items \
            of each kind it holds. 404 when the project has no plan.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || {
            json!({ "type": "object", "required": ["plan", "readiness", "counts"], "properties": {
                "plan": { "type": "object" }, "readiness": { "type": "object" }, "counts": { "type": "object" } } })
        },
    },
    Tool {
        name: "tm_dr_update_plan",
        title: "Change a disaster recovery plan",
        description: "Changes the owner, criticality and objectives (minutes) of a plan; omitted fields are kept. RTO may not exceed \
            MTPD and may not drop below an element's.",
        read_only: false,
        destructive: true,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId"], "properties": {
                "projectId": project_prop(), "owner": { "type": "string" },
                "criticality": enum_prop(&["tier1", "tier2", "tier3", "tier4"], "How critical the IT service is (tier1 most)"),
                "mtpdMinutes": { "type": "integer", "minimum": 1 }, "rtoMinutes": { "type": "integer", "minimum": 1 },
                "rpoMinutes": { "type": "integer", "minimum": 0 } } })
        },
        output: || json!({ "type": "object", "required": ["plan"], "properties": { "plan": { "type": "object" } } }),
    },
    Tool {
        name: "tm_dr_list_items",
        title: "List disaster recovery items",
        description: "Elements, dependencies, business impacts, disruptions, strategies, runbooks, tests, action items, roles or \
            communication rules of a plan.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "kind"], "properties": {
                "projectId": project_prop(), "kind": enum_prop(DR_KINDS, "What to list"),
                "limit": limit_prop(), "detail": detail_prop() } })
        },
        output: || {
            json!({ "type": "object", "required": ["kind", "items"], "properties": {
                "kind": { "type": "string" }, "items": { "type": "array" }, "truncated": { "type": "boolean" } } })
        },
    },
    Tool {
        name: "tm_dr_save_item",
        title: "Create or change a disaster recovery item",
        description: "Creates an item (`data` is the kind's input; unknown fields are rejected), or with `itemId` changes the given fields \
            of an existing one (the rest is kept). Secrets never belong in a plan: reference them.",
        read_only: false,
        destructive: true,
        idempotent: false,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "kind", "data"], "properties": {
                "projectId": project_prop(), "kind": enum_prop(DR_KINDS, "The kind of item"),
                "itemId": id_prop("Item to change; omit to create"),
                "data": { "type": "object", "description": "The kind's input fields (all to create; the ones to change with itemId)" } } })
        },
        output: || json!({ "type": "object", "required": ["item", "created"], "properties": { "item": { "type": "object" }, "created": { "type": "boolean" } } }),
    },
    Tool {
        name: "tm_dr_delete_item",
        title: "Delete a disaster recovery item",
        description: "Deletes an item of a plan.",
        read_only: false,
        destructive: true,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "kind", "itemId"], "properties": {
                "projectId": project_prop(), "kind": enum_prop(DR_KINDS, "The kind of item"),
                "itemId": id_prop("Item to delete") } })
        },
        output: || json!({ "type": "object", "required": ["deleted"], "properties": { "deleted": { "type": "string" } } }),
    },
    Tool {
        name: "tm_dr_analyse",
        title: "Analyse a disaster recovery plan",
        description: "readiness (score and gaps), dependency-analysis (restore order, single points of failure, RTO conflicts), \
            strategy-check (strategies against the objectives), compliance (NIST SP 800-34 and BSI 200-4) or \
            disruption-suggestions (catalog entries not yet in the plan). Computed from the data; nothing is changed.",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || {
            json!({ "type": "object", "required": ["projectId", "analysis"], "properties": {
                "projectId": project_prop(), "analysis": enum_prop(DR_ANALYSES, "Which analysis") } })
        },
        output: || json!({ "type": "object", "required": ["analysis", "result"], "properties": { "analysis": { "type": "string" } } }),
    },
    Tool {
        name: "tm_dr_get_handbook",
        title: "Get the disaster recovery handbook",
        description: "The plan as Markdown, generated from its data (the live draft, not an approved version).",
        read_only: true,
        destructive: false,
        idempotent: true,
        schema: || json!({ "type": "object", "required": ["projectId"], "properties": { "projectId": project_prop() } }),
        output: || json!({ "type": "object", "required": ["markdown"], "properties": { "markdown": { "type": "string" } } }),
    },
];

pub(super) async fn run(backend: &dyn Backend, name: &str, args: &Args) -> Option<Out> {
    Some(match name {
        "tm_tra_create" => tra_create(backend, args).await,
        "tm_tra_summary" => tra_summary(backend, args).await,
        "tm_tra_get_stride_matrix" => tra_stride_matrix(backend, args).await,
        "tm_tra_get_requirements" => tra_requirements(backend, args).await,
        "tm_tra_set_stride_cell_not_applicable" => tra_stride_na(backend, args).await,
        "tm_tra_list" => tra_list(backend, args).await,
        "tm_tra_save_item" => tra_save_item(backend, args).await,
        "tm_tra_delete_item" => tra_delete_item(backend, args).await,
        "tm_tra_suggest_threats" => tra_suggest(backend, args).await,
        "tm_tra_set_threat_status" => tra_set_status(backend, args).await,
        "tm_dr_list_plans" => dr_list_plans(backend).await,
        "tm_dr_create_plan" => dr_create_plan(backend, args).await,
        "tm_dr_get_plan" => dr_get_plan(backend, args).await,
        "tm_dr_update_plan" => dr_update_plan(backend, args).await,
        "tm_dr_list_items" => dr_list_items(backend, args).await,
        "tm_dr_save_item" => dr_save_item(backend, args).await,
        "tm_dr_delete_item" => dr_delete_item(backend, args).await,
        "tm_dr_analyse" => dr_analyse(backend, args).await,
        "tm_dr_get_handbook" => dr_handbook(backend, args).await,
        _ => return None,
    })
}

// ── threat risk analysis ────────────────────────────────────────────────────

/// The id of a project's threat model.
async fn tm_of(backend: &dyn Backend, project: Uuid) -> Result<Uuid, Fail> {
    let tm = get(backend, format!("/projects/{project}/threat-model")).await?;
    uuid_of(&tm, "id")
}

/// What identifies a threat model item in a concise listing.
const TRA_CONCISE: &[&str] = &[
    "id",
    "displayId",
    "name",
    "title",
    "type",
    "category",
    "status",
    "effectiveStatus",
    "currentLevel",
    "trust",
    "zoneId",
];

fn version_of(item: &Value, what: &str) -> Result<i64, Fail> {
    item.get("version")
        .and_then(Value::as_i64)
        .ok_or_else(|| Fail(format!("the {what} has no version")))
}

/// `current` with the fields of `changes` put over it.
fn merged(current: &Value, changes: &Value) -> Value {
    let mut out: Map<String, Value> = current.as_object().cloned().unwrap_or_default();
    for (k, v) in changes.as_object().into_iter().flatten() {
        out.insert(k.clone(), v.clone());
    }
    Value::Object(out)
}

fn object<'a>(args: &'a Args, key: &str) -> Result<&'a Value, Fail> {
    args.get(key)
        .filter(|v| v.is_object())
        .ok_or_else(|| Fail(format!("\"{key}\" must be an object")))
}

async fn tra_create(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let name = match opt_str(args, "name")?.filter(|n| !n.trim().is_empty()) {
        Some(n) => n.to_owned(),
        None => {
            let project = get(backend, format!("/projects/{pid}")).await?;
            format!(
                "{} threat model",
                project
                    .get("name")
                    .and_then(Value::as_str)
                    .unwrap_or("Project")
            )
        }
    };
    let mut body = json!({ "name": name });
    for key in ["scope", "objectives", "assumptions", "exclusions"] {
        if let Some(v) = opt_str(args, key)? {
            body[key] = json!(v);
        }
    }
    let tm = send(
        backend,
        ApiRequest::new(Method::Post, format!("/projects/{pid}/threat-model")).json(body),
    )
    .await?;
    Ok(json!({ "threatModel": tm }))
}

async fn tra_summary(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let tm = get(backend, format!("/projects/{pid}/threat-model")).await?;
    let tid = uuid_of(&tm, "id")?;
    let summary = get(backend, format!("/threat-models/{tid}/summary")).await?;
    Ok(json!({ "threatModel": tm, "summary": summary }))
}

async fn tra_stride_matrix(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let tm = get(backend, format!("/projects/{pid}/threat-model")).await?;
    let tid = uuid_of(&tm, "id")?;
    let matrix = get(backend, format!("/threat-models/{tid}/stride-matrix")).await?;
    Ok(json!({ "method": tm["method"], "matrix": matrix }))
}

async fn tra_requirements(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let tid = tm_of(backend, pid).await?;
    get(backend, format!("/threat-models/{tid}/requirements/report")).await
}

async fn tra_stride_na(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let tid = tm_of(backend, pid).await?;
    let base = format!("/threat-models/{tid}/stride-matrix/not-applicable");
    if let Some(decision) = opt_str(args, "remove")? {
        let decision = decision
            .parse::<Uuid>()
            .map_err(|_| Fail("remove: not an id".into()))?;
        send(
            backend,
            ApiRequest::new(Method::Delete, format!("{base}/{decision}")),
        )
        .await?;
        return Ok(json!({ "removed": true }));
    }
    let body = json!({
        "kind": choice(args, "kind", &["component", "flow"], None)?,
        "targetId": id(args, "targetId")?,
        "category": choice(args, "category", &["spoofing", "tampering", "repudiation", "information-disclosure", "denial-of-service", "elevation-of-privilege"], None)?,
        "reason": string(args, "reason")?,
    });
    let made = send(backend, ApiRequest::new(Method::Post, base).json(body)).await?;
    Ok(json!({ "decisionId": made["id"] }))
}

async fn tra_list(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let collection = choice(args, "collection", TRA_LISTS, None)?;
    let (cap, verbose) = (limit(args)?, full(args)?);
    let tid = tm_of(backend, pid).await?;
    let path = format!("/threat-models/{tid}/{collection}");
    let (mut items, truncated) = if TRA_PAGED.contains(&collection) {
        all_pages(backend, ApiRequest::new(Method::Get, path), cap).await?
    } else {
        let all = send(backend, ApiRequest::new(Method::Get, path)).await?;
        let mut all = all.as_array().cloned().unwrap_or_default();
        let cut = all.len() > cap;
        all.truncate(cap);
        (all, cut)
    };
    if !verbose {
        items = items.iter().map(|i| pick(i, TRA_CONCISE)).collect();
    }
    let mut out = json!({ "collection": collection, "items": items });
    if truncated {
        out["truncated"] = json!(true);
    }
    Ok(out)
}

async fn tra_save_item(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let collection = choice(args, "collection", TRA_ITEMS, None)?;
    let item = object(args, "item")?;
    let tid = tm_of(backend, pid).await?;
    let base = format!("/threat-models/{tid}/{collection}");
    match super::opt_id(args, "itemId")? {
        None => {
            let created = send(
                backend,
                ApiRequest::new(Method::Post, base).json(item.clone()),
            )
            .await?;
            Ok(json!({ "item": created, "created": true }))
        }
        Some(iid) => {
            let current = get(backend, format!("{base}/{iid}")).await?;
            let mut put =
                ApiRequest::new(Method::Put, format!("{base}/{iid}")).json(merged(&current, item));
            put.if_match = Some(version_of(&current, "item")?);
            let saved = send(backend, put).await?;
            Ok(json!({ "item": saved, "created": false }))
        }
    }
}

async fn tra_delete_item(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let collection = choice(args, "collection", TRA_ITEMS, None)?;
    let iid = id(args, "itemId")?;
    let tid = tm_of(backend, pid).await?;
    send(
        backend,
        ApiRequest::new(
            Method::Delete,
            format!("/threat-models/{tid}/{collection}/{iid}"),
        ),
    )
    .await?;
    Ok(json!({ "deleted": iid }))
}

async fn tra_suggest(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let tid = tm_of(backend, pid).await?;
    send(
        backend,
        ApiRequest::new(
            Method::Post,
            format!("/threat-models/{tid}/threats/suggest"),
        ),
    )
    .await
}

async fn tra_set_status(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let status = choice(args, "status", &["open", "dismissed"], None)?;
    let ids: Vec<Uuid> = array(args, "threatIds")?
        .iter()
        .map(|v| {
            v.as_str()
                .and_then(|s| s.parse().ok())
                .ok_or_else(|| Fail("\"threatIds\" must be UUID strings".into()))
        })
        .collect::<Result<_, _>>()?;
    if ids.is_empty() {
        return Err(Fail("\"threatIds\" needs at least one id".into()));
    }
    let mut body = json!({ "ids": ids, "status": status });
    if status == "dismissed" {
        body["reason"] =
            json!(string(args, "reason")
                .map_err(|_| Fail("\"reason\" is required to dismiss".into()))?);
    }
    let tid = tm_of(backend, pid).await?;
    let threats = send(
        backend,
        ApiRequest::new(
            Method::Post,
            format!("/threat-models/{tid}/threats/bulk-status"),
        )
        .json(body),
    )
    .await?;
    Ok(json!({ "threats": threats }))
}

// ── disaster recovery ───────────────────────────────────────────────────────

async fn dr_list_plans(backend: &dyn Backend) -> Out {
    get(backend, "/dr/cockpit".into()).await
}

async fn dr_create_plan(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let plan = send(
        backend,
        ApiRequest::new(Method::Post, format!("/projects/{pid}/dr")),
    )
    .await?;
    Ok(json!({ "plan": plan }))
}

async fn dr_get_plan(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let plan = get(backend, format!("/projects/{pid}/dr")).await?;
    let readiness = get(backend, format!("/projects/{pid}/dr/readiness")).await?;
    let mut counts = Map::new();
    for kind in DR_KINDS {
        let items = get(backend, format!("/projects/{pid}/dr/{kind}")).await?;
        counts.insert(
            (*kind).to_owned(),
            json!(items.as_array().map_or(0, Vec::len)),
        );
    }
    Ok(json!({ "plan": plan, "readiness": readiness, "counts": counts }))
}

async fn dr_update_plan(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let current = get(backend, format!("/projects/{pid}/dr")).await?;
    let mut body = Map::new();
    // Only the disaster recovery fields go back; name and description are the project's.
    for key in [
        "owner",
        "criticality",
        "mtpdMinutes",
        "rtoMinutes",
        "rpoMinutes",
    ] {
        if let Some(v) = current.get(key).filter(|v| !v.is_null()) {
            body.insert(key.to_owned(), v.clone());
        }
    }
    if let Some(v) = opt_str(args, "owner")? {
        body.insert("owner".into(), json!(v));
    }
    if opt_str(args, "criticality")?.is_some() {
        body.insert(
            "criticality".into(),
            json!(choice(
                args,
                "criticality",
                &["tier1", "tier2", "tier3", "tier4"],
                None
            )?),
        );
    }
    for key in ["mtpdMinutes", "rtoMinutes", "rpoMinutes"] {
        match args.get(key) {
            None | Some(Value::Null) => {}
            Some(v) if v.as_i64().is_some_and(|n| n >= 0) => {
                body.insert(key.to_owned(), v.clone());
            }
            Some(_) => return Err(Fail(format!("\"{key}\" must be a whole number of minutes"))),
        }
    }
    let mut patch =
        ApiRequest::new(Method::Patch, format!("/projects/{pid}/dr")).json(Value::Object(body));
    patch.if_match = Some(version_of(&current, "plan")?);
    let plan = send(backend, patch).await?;
    Ok(json!({ "plan": plan }))
}

/// The fields of an item's data that say what it is, for a concise listing.
const DR_CONCISE: &[&str] = &[
    "name",
    "title",
    "status",
    "phase",
    "owner",
    "role",
    "decision",
    "likelihood",
    "impact",
    "rtoMinutes",
    "rpoMinutes",
    "dueDate",
];

async fn dr_list_items(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let kind = choice(args, "kind", DR_KINDS, None)?;
    let (cap, verbose) = (limit(args)?, full(args)?);
    let all = get(backend, format!("/projects/{pid}/dr/{kind}")).await?;
    let mut items = all.as_array().cloned().unwrap_or_default();
    let truncated = items.len() > cap;
    items.truncate(cap);
    if !verbose {
        items = items
            .iter()
            .map(|i| {
                let mut out = pick(i, &["id", "version"]);
                out["data"] = i
                    .get("data")
                    .map(|d| pick(d, DR_CONCISE))
                    .unwrap_or(Value::Null);
                out
            })
            .collect();
    }
    let mut out = json!({ "kind": kind, "items": items });
    if truncated {
        out["truncated"] = json!(true);
    }
    Ok(out)
}

async fn dr_save_item(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let kind = choice(args, "kind", DR_KINDS, None)?;
    let data = object(args, "data")?;
    let base = format!("/projects/{pid}/dr/{kind}");
    match super::opt_id(args, "itemId")? {
        None => {
            let created = send(
                backend,
                ApiRequest::new(Method::Post, base).json(data.clone()),
            )
            .await?;
            Ok(json!({ "item": created, "created": true }))
        }
        Some(iid) => {
            let current = get(backend, format!("{base}/{iid}")).await?;
            let stored = current.get("data").cloned().unwrap_or_else(|| json!({}));
            let mut put =
                ApiRequest::new(Method::Put, format!("{base}/{iid}")).json(merged(&stored, data));
            put.if_match = Some(version_of(&current, "item")?);
            let saved = send(backend, put).await?;
            Ok(json!({ "item": saved, "created": false }))
        }
    }
}

async fn dr_delete_item(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let kind = choice(args, "kind", DR_KINDS, None)?;
    let iid = id(args, "itemId")?;
    send(
        backend,
        ApiRequest::new(Method::Delete, format!("/projects/{pid}/dr/{kind}/{iid}")),
    )
    .await?;
    Ok(json!({ "deleted": iid }))
}

async fn dr_analyse(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let analysis = choice(args, "analysis", DR_ANALYSES, None)?;
    let result = get(backend, format!("/projects/{pid}/dr/{analysis}")).await?;
    Ok(json!({ "analysis": analysis, "result": result }))
}

async fn dr_handbook(backend: &dyn Backend, args: &Args) -> Out {
    let pid = id(args, "projectId")?;
    let text = get(backend, format!("/projects/{pid}/dr/handbook")).await?;
    let markdown = match text {
        Value::String(s) => s,
        other => other.to_string(),
    };
    Ok(json!({ "markdown": markdown }))
}
