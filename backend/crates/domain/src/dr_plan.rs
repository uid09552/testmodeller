//! Disaster recovery analyses and documents (ADR 0032): dependency analysis, strategy gap
//! check, compliance mapping, the disruption catalog and the handbook. Pure functions over the
//! items of one IT service.

use std::collections::HashSet;
use std::fmt::Write;

use chrono::{Duration, NaiveDate};
use serde::Serialize;
use uuid::Uuid;

use crate::dr::{
    readiness, ActionItemInput, ActionStatus, BusinessImpactInput, Category,
    CommunicationRuleInput, Decision, DependencyCriticality, DependencyInput, DisruptionInput,
    ElementInput, ReadinessInput, RoleInput, RunbookInput, RunbookStatus, ServiceInput,
    StrategyInput, TestInput, TestStatus,
};

/// Everything the analyses read: one IT service with its items, each with its id.
pub struct PlanData<'a> {
    /// The IT service.
    pub service: &'a ServiceInput,
    /// Elements.
    pub elements: &'a [(Uuid, ElementInput)],
    /// Disruptions.
    pub disruptions: &'a [(Uuid, DisruptionInput)],
    /// Runbooks.
    pub runbooks: &'a [(Uuid, RunbookInput)],
    /// DR tests.
    pub tests: &'a [(Uuid, TestInput)],
    /// Action items.
    pub actions: &'a [(Uuid, ActionItemInput)],
    /// Dependencies.
    pub dependencies: &'a [(Uuid, DependencyInput)],
    /// Business impacts.
    pub impacts: &'a [(Uuid, BusinessImpactInput)],
    /// Strategies.
    pub strategies: &'a [(Uuid, StrategyInput)],
    /// Roles.
    pub roles: &'a [(Uuid, RoleInput)],
    /// Communication rules.
    pub rules: &'a [(Uuid, CommunicationRuleInput)],
    /// Today.
    pub today: NaiveDate,
}

// ---- dependency analysis ---------------------------------------------------------------------

/// A target that critical parts cannot recover without.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Spof {
    /// Name of the target.
    pub target: String,
    /// Its element id, when it is an element.
    pub target_element_id: Option<Uuid>,
    /// `shared_critical_dependency` or `critical_without_dr_plan`.
    pub reason: &'static str,
}

/// A dependency whose recovery time is longer than the dependent element's.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RtoConflict {
    /// The dependency.
    pub dependency_id: Uuid,
    /// The dependent element.
    pub element_id: Uuid,
    /// Its RTO.
    pub element_rto_minutes: u32,
    /// The target's RTO.
    pub dependency_rto_minutes: u32,
}

/// Result of [`dependency_analysis`].
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencyAnalysis {
    /// Element ids, what others depend on first.
    pub restore_order: Vec<Uuid>,
    /// Elements that depend on each other in a circle; not in `restore_order`.
    pub cyclic: Vec<Uuid>,
    /// Single points of failure.
    pub single_points_of_failure: Vec<Spof>,
    /// RTO conflicts.
    pub rto_conflicts: Vec<RtoConflict>,
}

/// Restore order (dependencies first, optional dependencies ignored), single points of failure
/// and RTO conflicts of an IT service.
pub fn dependency_analysis(d: &PlanData<'_>) -> DependencyAnalysis {
    let ids: Vec<Uuid> = d.elements.iter().map(|(id, _)| *id).collect();
    let rto_of = |id: Uuid| {
        d.elements
            .iter()
            .find(|(e, _)| *e == id)
            .and_then(|(_, e)| e.rto_minutes)
            .or(d.service.rto_minutes)
    };

    // Kahn: an element is ready when every element it depends on is restored.
    let internal = |dep: &&(Uuid, DependencyInput)| {
        dep.1.criticality != DependencyCriticality::Optional
            && dep.1.target_element_id.is_some_and(|t| ids.contains(&t))
            && ids.contains(&dep.1.element_id)
    };
    let mut pending: Vec<Uuid> = ids.clone();
    let mut order = Vec::new();
    loop {
        let ready: Vec<Uuid> = pending
            .iter()
            .copied()
            .filter(|e| {
                d.dependencies
                    .iter()
                    .filter(internal)
                    .filter(|(_, dep)| dep.element_id == *e)
                    .all(|(_, dep)| dep.target_element_id.is_none_or(|t| order.contains(&t)))
            })
            .collect();
        if ready.is_empty() {
            break;
        }
        for r in ready {
            order.push(r);
            pending.retain(|p| *p != r);
        }
    }

    // Targets by key, with the distinct elements that depend on them critically.
    let mut by_target: Vec<(String, Option<Uuid>, bool, Vec<Uuid>)> = Vec::new();
    for (_, dep) in d.dependencies {
        if dep.criticality != DependencyCriticality::Critical {
            continue;
        }
        let key = dep
            .target_element_id
            .map_or_else(|| dep.target_name.to_lowercase(), |t| t.to_string());
        match by_target.iter_mut().find(|(k, ..)| *k == key) {
            Some((_, _, own_plan, users)) => {
                *own_plan |= dep.has_own_dr_plan;
                if !users.contains(&dep.element_id) {
                    users.push(dep.element_id);
                }
            }
            None => by_target.push((
                key,
                dep.target_element_id,
                dep.has_own_dr_plan,
                vec![dep.element_id],
            )),
        }
    }
    let mut spofs = Vec::new();
    for (key, element, own_plan, users) in by_target {
        let name = element
            .and_then(|t| {
                d.elements
                    .iter()
                    .find(|(e, _)| *e == t)
                    .map(|(_, e)| e.name.clone())
            })
            .unwrap_or_else(|| {
                d.dependencies
                    .iter()
                    .find(|(_, x)| x.target_name.to_lowercase() == key)
                    .map_or(key.clone(), |(_, x)| x.target_name.clone())
            });
        let reason = if users.len() >= 2 {
            Some("shared_critical_dependency")
        } else if element.is_none() && !own_plan {
            Some("critical_without_dr_plan")
        } else {
            None
        };
        if let Some(reason) = reason {
            spofs.push(Spof {
                target: name,
                target_element_id: element,
                reason,
            });
        }
    }

    let conflicts = d
        .dependencies
        .iter()
        .filter_map(|(id, dep)| {
            let theirs = dep
                .dependency_rto_minutes
                .or_else(|| dep.target_element_id.and_then(rto_of))?;
            let mine = rto_of(dep.element_id)?;
            (theirs > mine).then_some(RtoConflict {
                dependency_id: *id,
                element_id: dep.element_id,
                element_rto_minutes: mine,
                dependency_rto_minutes: theirs,
            })
        })
        .collect();

    DependencyAnalysis {
        restore_order: order,
        cyclic: pending,
        single_points_of_failure: spofs,
        rto_conflicts: conflicts,
    }
}

// ---- strategy gap check --------------------------------------------------------------------------

/// Whether a strategy reaches the objective.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StrategyCheck {
    /// The strategy.
    pub strategy_id: Uuid,
    /// `meets`, `gap` or `no_objective`.
    pub status: &'static str,
    /// Estimated minus required recovery time; above 0 is a gap.
    pub rto_gap_minutes: Option<i64>,
    /// Estimated minus required data loss.
    pub rpo_gap_minutes: Option<i64>,
}

/// Compares each strategy's estimate with the objective of its element, else of the service.
pub fn strategy_checks(d: &PlanData<'_>) -> Vec<StrategyCheck> {
    d.strategies
        .iter()
        .map(|(id, s)| {
            let element = s
                .element_id
                .and_then(|e| d.elements.iter().find(|(i, _)| *i == e).map(|(_, e)| e));
            let want_rto = element
                .and_then(|e| e.rto_minutes)
                .or(d.service.rto_minutes);
            let want_rpo = element
                .and_then(|e| e.rpo_minutes)
                .or(d.service.rpo_minutes);
            let gap = |est: Option<u32>, want: Option<u32>| match (est, want) {
                (Some(e), Some(w)) => Some(i64::from(e) - i64::from(w)),
                _ => None,
            };
            let (rto, rpo) = (
                gap(s.estimated_rto_minutes, want_rto),
                gap(s.estimated_rpo_minutes, want_rpo),
            );
            let status = match (rto, rpo) {
                (None, None) => "no_objective",
                _ if rto.is_some_and(|g| g > 0) || rpo.is_some_and(|g| g > 0) => "gap",
                _ => "meets",
            };
            StrategyCheck {
                strategy_id: *id,
                status,
                rto_gap_minutes: rto,
                rpo_gap_minutes: rpo,
            }
        })
        .collect()
}

// ---- compliance --------------------------------------------------------------------------------

/// One requirement of a standard and how far the plan meets it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Requirement {
    /// `NIST SP 800-34` or `BSI 200-4`.
    pub standard: &'static str,
    /// Step or element of the standard.
    pub reference: &'static str,
    /// What the standard asks for.
    pub title: &'static str,
    /// `met`, `partial` or `open`.
    pub status: &'static str,
    /// Where in the tool to work on it.
    pub hint: &'static str,
}

/// Requirements of NIST SP 800-34 Rev. 1 and BSI-Standard 200-4 mapped to what the plan holds.
/// A summary for design, not a certification: check the standards before claiming compliance.
pub fn compliance(d: &PlanData<'_>) -> Vec<Requirement> {
    let st = |ok: bool, some: bool| {
        if ok {
            "met"
        } else if some {
            "partial"
        } else {
            "open"
        }
    };
    let obj = d.service.rto_minutes.is_some() && d.service.rpo_minutes.is_some();
    let mtpd = d.service.mtpd_minutes.is_some();
    let needing: Vec<Uuid> = d
        .disruptions
        .iter()
        .filter(|(_, x)| x.decision == Decision::DrRequired)
        .map(|(id, _)| *id)
        .collect();
    let covered = needing
        .iter()
        .filter(|id| {
            d.strategies
                .iter()
                .any(|(_, s)| s.disruption_ids.contains(id))
        })
        .count();
    let oldest = d.today - Duration::days(365);
    let tested = d.tests.iter().any(|(_, t)| {
        t.status == TestStatus::Completed && t.executed_on.is_some_and(|x| x >= oldest)
    });
    let approved = d
        .runbooks
        .iter()
        .any(|(_, r)| r.status == RunbookStatus::Approved);
    let overdue = d
        .actions
        .iter()
        .any(|(_, a)| a.status != ActionStatus::Done && a.due_date.is_some_and(|x| x < d.today));
    let deputies = !d.roles.is_empty() && d.roles.iter().all(|(_, r)| !r.deputy.is_empty());
    let gaps = strategy_checks(d).iter().any(|c| c.status == "gap");
    let nist = "NIST SP 800-34";
    let bsi = "BSI 200-4";
    let iso = "ISO 22301";
    let decided = !d.disruptions.is_empty()
        && d.disruptions
            .iter()
            .all(|(_, x)| x.decision != Decision::Undecided);
    let some_decided = d
        .disruptions
        .iter()
        .any(|(_, x)| x.decision != Decision::Undecided);
    let measured = d
        .tests
        .iter()
        .any(|(_, t)| t.measured_rto_minutes.is_some());
    vec![
        Requirement {
            standard: nist,
            reference: "Step 2",
            title: "Business impact analysis with MTPD, RTO and RPO",
            status: st(
                !d.impacts.is_empty() && obj && mtpd,
                !d.impacts.is_empty() || obj,
            ),
            hint: "Business impacts; IT services",
        },
        Requirement {
            standard: nist,
            reference: "Step 3",
            title: "Preventive controls: dependencies identified",
            status: st(!d.dependencies.is_empty(), false),
            hint: "Dependencies",
        },
        Requirement {
            standard: nist,
            reference: "Step 4",
            title: "Contingency strategies for every disruption that needs DR",
            status: st(!needing.is_empty() && covered == needing.len(), covered > 0),
            hint: "Strategies",
        },
        Requirement {
            standard: nist,
            reference: "Step 5",
            title: "Contingency plan with approved runbooks",
            status: st(approved, !d.runbooks.is_empty()),
            hint: "Runbooks; Plan versions",
        },
        Requirement {
            standard: nist,
            reference: "Step 6",
            title: "Testing, training and exercises within the last year",
            status: st(tested, !d.tests.is_empty()),
            hint: "DR tests",
        },
        Requirement {
            standard: nist,
            reference: "Step 7",
            title: "Plan maintenance: no overdue follow-ups",
            status: st(!overdue && !d.actions.is_empty(), !overdue),
            hint: "Action items",
        },
        Requirement {
            standard: bsi,
            reference: "BAO",
            title: "Emergency organisation: roles with deputies",
            status: st(deputies, !d.roles.is_empty()),
            hint: "Roles",
        },
        Requirement {
            standard: bsi,
            reference: "MTA, WAZ, MTDV",
            title: "Maximum tolerable downtime, recovery time and data loss defined",
            status: st(obj && mtpd, obj || mtpd),
            hint: "IT services",
        },
        Requirement {
            standard: bsi,
            reference: "BIA",
            title: "Process assessment of impact over time",
            status: st(d.impacts.len() >= 2, !d.impacts.is_empty()),
            hint: "Business impacts",
        },
        Requirement {
            standard: bsi,
            reference: "Soll-Ist-Vergleich",
            title: "Required against actual recovery capability",
            status: st(!d.strategies.is_empty() && !gaps, !d.strategies.is_empty()),
            hint: "Strategies",
        },
        Requirement {
            standard: bsi,
            reference: "Alarmierung, Eskalation",
            title: "Communication rules for alerting and escalation",
            status: st(!d.rules.is_empty(), false),
            hint: "Communication rules",
        },
        Requirement {
            standard: bsi,
            reference: "Notfallhandbuch",
            title: "Emergency handbook approved",
            status: st(false, approved),
            hint: "Plan versions",
        },
        Requirement {
            standard: bsi,
            reference: "Tests und Übungen",
            title: "Exercises with measured recovery time",
            status: st(
                d.tests
                    .iter()
                    .any(|(_, t)| t.measured_rto_minutes.is_some()),
                !d.tests.is_empty(),
            ),
            hint: "DR tests",
        },
        Requirement {
            standard: bsi,
            reference: "Kontinuierliche Verbesserung",
            title: "Improvement follow-ups tracked",
            status: st(!d.actions.is_empty(), false),
            hint: "Action items",
        },
        Requirement {
            standard: iso,
            reference: "8.2.2",
            title: "Business impact analysis with recovery objectives",
            status: st(
                !d.impacts.is_empty() && obj && mtpd,
                !d.impacts.is_empty() || obj,
            ),
            hint: "Business impacts; IT services",
        },
        Requirement {
            standard: iso,
            reference: "8.2.3",
            title: "Risk assessment: every disruption assessed and decided",
            status: st(decided, some_decided),
            hint: "Disruptions",
        },
        Requirement {
            standard: iso,
            reference: "8.3",
            title: "Continuity strategies and solutions chosen and checked against the objectives",
            status: st(
                !d.strategies.is_empty() && covered == needing.len() && !gaps,
                !d.strategies.is_empty(),
            ),
            hint: "Strategies",
        },
        Requirement {
            standard: iso,
            reference: "8.4",
            title: "Continuity plans and procedures: approved runbooks and roles",
            status: st(
                approved && !d.roles.is_empty(),
                approved || !d.runbooks.is_empty(),
            ),
            hint: "Runbooks; Roles",
        },
        Requirement {
            standard: iso,
            reference: "8.5",
            title: "Exercise programme: a completed test within the last year",
            status: st(tested, !d.tests.is_empty()),
            hint: "DR tests",
        },
        Requirement {
            standard: iso,
            reference: "9.1",
            title: "Monitoring and measurement: recovery time measured in a test",
            status: st(measured, false),
            hint: "DR tests",
        },
        Requirement {
            standard: iso,
            reference: "10.2",
            title: "Continual improvement: follow-ups tracked and not overdue",
            status: st(!d.actions.is_empty() && !overdue, false),
            hint: "Action items",
        },
    ]
}

// ---- disruption catalog -----------------------------------------------------------------------------

/// A disruption many IT services should consider.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Template {
    /// Stable id.
    pub id: &'static str,
    /// Category.
    pub category: Category,
    /// Name.
    pub name: &'static str,
    /// Description.
    pub description: &'static str,
}

const fn tpl(
    id: &'static str,
    category: Category,
    name: &'static str,
    description: &'static str,
) -> Template {
    Template {
        id,
        category,
        name,
        description,
    }
}

/// The catalog (from dra-plan's scenario catalog).
pub const CATALOG: &[Template] = &[
    tpl(
        "site-outage",
        Category::HardwareFailure,
        "Data center or region outage",
        "The primary data center or cloud region is completely unavailable.",
    ),
    tpl(
        "server-failure",
        Category::HardwareFailure,
        "Server failure",
        "A physical or virtual server hosting the service fails.",
    ),
    tpl(
        "storage-failure",
        Category::HardwareFailure,
        "Storage failure",
        "Storage systems fail or become read-only.",
    ),
    tpl(
        "network-outage",
        Category::NetworkOutage,
        "Network outage",
        "Loss of network connectivity between components or to users.",
    ),
    tpl(
        "dns-failure",
        Category::NetworkOutage,
        "DNS failure",
        "Name resolution fails or returns wrong records.",
    ),
    tpl(
        "bad-deployment",
        Category::SoftwareFailure,
        "Failed deployment",
        "A release or configuration change breaks the service.",
    ),
    tpl(
        "certificate-expiry",
        Category::SoftwareFailure,
        "Certificate or secret expiry",
        "An expired certificate or secret blocks communication.",
    ),
    tpl(
        "database-failure",
        Category::SoftwareFailure,
        "Database failure",
        "The primary database becomes unavailable.",
    ),
    tpl(
        "data-corruption",
        Category::DataLoss,
        "Database corruption",
        "Data is corrupted by software faults or operator error.",
    ),
    tpl(
        "backup-unusable",
        Category::DataLoss,
        "Backup unusable",
        "Backups are missing, incomplete or cannot be restored.",
    ),
    tpl(
        "ransomware",
        Category::CyberAttack,
        "Ransomware",
        "Systems and data are encrypted by ransomware; a clean rebuild is required.",
    ),
    tpl(
        "ddos",
        Category::CyberAttack,
        "DDoS attack",
        "The service is overloaded by a distributed denial-of-service attack.",
    ),
    tpl(
        "compromised-credentials",
        Category::CyberAttack,
        "Compromised credentials",
        "Privileged credentials are compromised.",
    ),
    tpl(
        "key-personnel-loss",
        Category::HumanError,
        "Critical administrator unavailable",
        "People with critical knowledge are unavailable.",
    ),
    tpl(
        "operator-error",
        Category::HumanError,
        "Operator error",
        "An administrator deletes or misconfigures critical resources.",
    ),
    tpl(
        "cloud-provider-outage",
        Category::SupplierFailure,
        "Cloud provider outage",
        "A cloud provider service used by the IT service fails.",
    ),
    tpl(
        "identity-provider-down",
        Category::SupplierFailure,
        "Identity provider unavailable",
        "Users and services cannot authenticate.",
    ),
    tpl(
        "external-api-outage",
        Category::SupplierFailure,
        "Supplier or SaaS outage",
        "A third-party API, SaaS or supplier the service depends on fails.",
    ),
    tpl(
        "building-unavailable",
        Category::NaturalDisaster,
        "Building unavailable",
        "Offices or operations centers cannot be accessed.",
    ),
    tpl(
        "power-outage",
        Category::PowerOutage,
        "Power outage",
        "Loss of power at the hosting site beyond UPS capacity.",
    ),
    tpl(
        "natural-disaster",
        Category::NaturalDisaster,
        "Flood, fire or storm",
        "A natural disaster damages or blocks the site.",
    ),
];

/// Catalog entries the service has no disruption of the same name for.
pub fn suggestions(existing: &[(Uuid, DisruptionInput)]) -> Vec<Template> {
    let have: HashSet<String> = existing
        .iter()
        .map(|(_, d)| d.name.to_lowercase())
        .collect();
    CATALOG
        .iter()
        .filter(|t| !have.contains(&t.name.to_lowercase()))
        .copied()
        .collect()
}

// ---- handbook ----------------------------------------------------------------------------------------

/// A table cell: one line, no pipes.
fn cell(s: &str) -> String {
    let t = s.replace(['\n', '\r'], " ").replace('|', "\\|");
    if t.is_empty() {
        "–".into()
    } else {
        t
    }
}

fn mins(v: Option<u32>) -> String {
    v.map_or("–".into(), |m| format!("{m} min"))
}

fn pretty<T: Serialize>(v: &T) -> String {
    serde_json::to_value(v)
        .ok()
        .and_then(|j| j.as_str().map(|s| s.replace('_', " ")))
        .unwrap_or_default()
}

/// The disaster recovery handbook of an IT service as Markdown, built from the plan data only.
/// It never contains more than the plan holds; plans reference secrets, they do not contain them.
pub fn handbook(d: &PlanData<'_>) -> String {
    let mut o = String::new();
    let s = d.service;
    let _ = writeln!(o, "# Disaster recovery plan: {}\n", s.name);
    let _ = writeln!(o, "Generated on {}.\n", d.today);
    let _ = writeln!(o, "## 1. Service\n");
    if !s.description.is_empty() {
        let _ = writeln!(o, "{}\n", s.description);
    }
    let _ = writeln!(o, "- Owner: {}", cell(&s.owner));
    let _ = writeln!(o, "- Criticality: {}", pretty(&s.criticality));
    let _ = writeln!(o, "- MTPD: {}", mins(s.mtpd_minutes));
    let _ = writeln!(o, "- RTO: {}", mins(s.rto_minutes));
    let _ = writeln!(o, "- RPO: {}\n", mins(s.rpo_minutes));

    let _ = writeln!(o, "## 2. Business impact\n");
    if d.impacts.is_empty() {
        let _ = writeln!(o, "_None recorded._\n");
    } else {
        let _ = writeln!(o, "| Process | Category | After | Rating | Data | Customers |\n| --- | --- | --- | --- | --- | --- |");
        for (_, i) in d.impacts {
            let _ = writeln!(
                o,
                "| {} | {} | {} | {} | {} | {} |",
                cell(&i.process_name),
                pretty(&i.category),
                pretty(&i.time_window),
                i.rating,
                pretty(&i.data_criticality),
                pretty(&i.customer_impact)
            );
        }
        let _ = writeln!(o);
    }

    let _ = writeln!(o, "## 3. Elements and dependencies\n");
    if d.elements.is_empty() {
        let _ = writeln!(o, "_No elements._\n");
    }
    let analysis = dependency_analysis(d);
    let name_of = |id: Uuid| {
        d.elements
            .iter()
            .find(|(e, _)| *e == id)
            .map_or("?".to_owned(), |(_, e)| e.name.clone())
    };
    for id in analysis.restore_order.iter().chain(analysis.cyclic.iter()) {
        if let Some((_, e)) = d.elements.iter().find(|(x, _)| x == id) {
            let _ = writeln!(
                o,
                "- **{}**: RTO {}, RPO {}",
                cell(&e.name),
                mins(e.rto_minutes),
                mins(e.rpo_minutes)
            );
        }
    }
    let _ = writeln!(o);
    for (_, dep) in d.dependencies {
        let target = dep
            .target_element_id
            .map_or_else(|| dep.target_name.clone(), name_of);
        let _ = writeln!(
            o,
            "- {} depends on {} ({}, {})",
            cell(&name_of(dep.element_id)),
            cell(&target),
            pretty(&dep.kind),
            pretty(&dep.criticality)
        );
    }
    if !analysis.restore_order.is_empty() {
        let order: Vec<String> = analysis.restore_order.iter().map(|i| name_of(*i)).collect();
        let _ = writeln!(o, "\nRestore order: {}.\n", order.join(" → "));
    }
    for sp in &analysis.single_points_of_failure {
        let _ = writeln!(
            o,
            "- Single point of failure: {} ({})",
            cell(&sp.target),
            sp.reason.replace('_', " ")
        );
    }

    let _ = writeln!(o, "\n## 4. Disruptions\n");
    if d.disruptions.is_empty() {
        let _ = writeln!(o, "_None recorded._\n");
    } else {
        let _ = writeln!(o, "| Disruption | Category | Likelihood | Impact | Risk | Decision |\n| --- | --- | --- | --- | --- | --- |");
        for (_, x) in d.disruptions {
            let _ = writeln!(
                o,
                "| {} | {} | {} | {} | {} | {} |",
                cell(&x.name),
                pretty(&x.category),
                x.likelihood,
                x.impact,
                x.risk_score(),
                pretty(&x.decision)
            );
        }
        let _ = writeln!(o);
    }

    let _ = writeln!(o, "## 5. Recovery strategies\n");
    let checks = strategy_checks(d);
    for (id, st) in d.strategies {
        let status = checks
            .iter()
            .find(|c| c.strategy_id == *id)
            .map_or("", |c| c.status);
        let _ = writeln!(
            o,
            "- **{}** ({}, {}): RTO {}, RPO {}; objective: {}",
            cell(&st.name),
            pretty(&st.strategy_type),
            pretty(&st.implementation),
            mins(st.estimated_rto_minutes),
            mins(st.estimated_rpo_minutes),
            status.replace('_', " ")
        );
    }
    if d.strategies.is_empty() {
        let _ = writeln!(o, "_None recorded._");
    }

    let _ = writeln!(o, "\n## 6. Runbooks\n");
    for (_, r) in d.runbooks {
        let _ = writeln!(o, "### {} ({})\n", cell(&r.name), pretty(&r.status));
        for (n, step) in r.steps.iter().enumerate() {
            let _ = writeln!(
                o,
                "{}. [{}] {}{}",
                n + 1,
                pretty(&step.phase),
                step.title,
                if step.owner_role.is_empty() {
                    String::new()
                } else {
                    format!(" (owner: {})", step.owner_role)
                }
            );
            if !step.instructions.is_empty() {
                let _ = writeln!(o, "   - {}", step.instructions.replace('\n', " "));
            }
            if !step.expected_result.is_empty() {
                let _ = writeln!(
                    o,
                    "   - Expected: {}",
                    step.expected_result.replace('\n', " ")
                );
            }
        }
        let _ = writeln!(o);
    }
    if d.runbooks.is_empty() {
        let _ = writeln!(o, "_None recorded._\n");
    }

    let _ = writeln!(o, "## 7. Roles and communication\n");
    for (_, r) in d.roles {
        let _ = writeln!(
            o,
            "- Level {}: **{}**: {}, deputy {}, contact {}",
            r.escalation_level,
            cell(&r.role_name),
            cell(&r.person),
            cell(&r.deputy),
            cell(&r.contact)
        );
    }
    for (_, c) in d.rules {
        let _ = writeln!(
            o,
            "- On {}: tell {} by {} ({}){}",
            pretty(&c.trigger),
            pretty(&c.audience),
            pretty(&c.channel),
            cell(&c.responsible_role),
            c.interval_minutes
                .map_or(String::new(), |m| format!(", every {m} min"))
        );
    }

    let _ = writeln!(o, "\n## 8. Tests and follow-ups\n");
    for (_, t) in d.tests {
        let result = t
            .result
            .map_or(String::new(), |r| format!(", {}", pretty(&r)));
        let _ = writeln!(
            o,
            "- {} ({}, {}{}): measured RTO {}, RPO {}",
            cell(&t.name),
            pretty(&t.test_type),
            pretty(&t.status),
            result,
            mins(t.measured_rto_minutes),
            mins(t.measured_rpo_minutes)
        );
    }
    for (_, a) in d.actions {
        let due = a.due_date.map_or(String::new(), |x| format!(", due {x}"));
        let _ = writeln!(
            o,
            "- Action: {} ({}{}{})",
            cell(&a.title),
            pretty(&a.status),
            due,
            if a.owner.is_empty() {
                String::new()
            } else {
                format!(", {}", a.owner)
            }
        );
    }

    let r = readiness(&ReadinessInput {
        objectives: d.service.objectives(),
        disruptions: d.disruptions,
        runbooks: d.runbooks,
        tests: d.tests,
        actions: d.actions,
        today: d.today,
    });
    let _ = writeln!(o, "\n## 9. Readiness\n\nScore {} of 100.", r.score);
    for g in r.gaps {
        let _ = writeln!(o, "- {}", g.message);
    }
    o
}

/// Whether a plan may be approved: objectives set and at least one approved runbook.
pub fn approval_gate(d: &PlanData<'_>) -> Result<(), String> {
    if d.service.rto_minutes.is_none() || d.service.rpo_minutes.is_none() {
        return Err("set the RTO and RPO of the IT service first".into());
    }
    if !d
        .runbooks
        .iter()
        .any(|(_, r)| r.status == RunbookStatus::Approved)
    {
        return Err("approve at least one runbook first".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dr::{Criticality, DependencyKind, Implementation};

    fn service() -> ServiceInput {
        ServiceInput {
            name: "ERP".into(),
            description: String::new(),
            owner: "Team".into(),
            criticality: Criticality::Tier1,
            mtpd_minutes: Some(240),
            rto_minutes: Some(60),
            rpo_minutes: Some(15),
        }
    }

    fn el(name: &str, rto: Option<u32>) -> (Uuid, ElementInput) {
        (
            Uuid::new_v4(),
            ElementInput {
                name: name.into(),
                description: String::new(),
                rto_minutes: rto,
                rpo_minutes: None,
            },
        )
    }

    fn dep(
        from: Uuid,
        to: Option<Uuid>,
        name: &str,
        crit: DependencyCriticality,
        own: bool,
    ) -> (Uuid, DependencyInput) {
        (
            Uuid::new_v4(),
            DependencyInput {
                element_id: from,
                kind: DependencyKind::Element,
                target_element_id: to,
                target_name: name.into(),
                criticality: crit,
                dependency_rto_minutes: None,
                has_own_dr_plan: own,
                notes: String::new(),
            },
        )
    }

    fn data<'a>(
        s: &'a ServiceInput,
        e: &'a [(Uuid, ElementInput)],
        d: &'a [(Uuid, DependencyInput)],
        st: &'a [(Uuid, StrategyInput)],
    ) -> PlanData<'a> {
        PlanData {
            service: s,
            elements: e,
            disruptions: &[],
            runbooks: &[],
            tests: &[],
            actions: &[],
            dependencies: d,
            impacts: &[],
            strategies: st,
            roles: &[],
            rules: &[],
            today: NaiveDate::from_ymd_opt(2026, 6, 1).unwrap(),
        }
    }

    #[test]
    fn restore_order_puts_dependencies_first_and_finds_cycles() {
        let s = service();
        let (db, app, web) = (el("db", Some(30)), el("app", Some(45)), el("web", None));
        let els = vec![web.clone(), app.clone(), db.clone()];
        let deps = vec![
            dep(
                web.0,
                Some(app.0),
                "",
                DependencyCriticality::Critical,
                false,
            ),
            dep(
                app.0,
                Some(db.0),
                "",
                DependencyCriticality::Critical,
                false,
            ),
        ];
        let a = dependency_analysis(&data(&s, &els, &deps, &[]));
        assert_eq!(a.restore_order, vec![db.0, app.0, web.0]);
        assert!(a.cyclic.is_empty());

        let circle = vec![
            dep(
                db.0,
                Some(app.0),
                "",
                DependencyCriticality::Critical,
                false,
            ),
            dep(
                app.0,
                Some(db.0),
                "",
                DependencyCriticality::Critical,
                false,
            ),
        ];
        let a = dependency_analysis(&data(&s, &els, &circle, &[]));
        assert_eq!(a.restore_order, vec![web.0]);
        assert_eq!(a.cyclic.len(), 2);
    }

    #[test]
    fn spofs_and_rto_conflicts() {
        let s = service();
        let (a, b) = (el("a", Some(30)), el("b", Some(30)));
        let els = vec![a.clone(), b.clone()];
        let mut shared = vec![
            dep(
                a.0,
                None,
                "Payment API",
                DependencyCriticality::Critical,
                true,
            ),
            dep(
                b.0,
                None,
                "payment api",
                DependencyCriticality::Critical,
                true,
            ),
            dep(
                a.0,
                None,
                "Mail relay",
                DependencyCriticality::Critical,
                false,
            ),
            dep(
                a.0,
                None,
                "Optional thing",
                DependencyCriticality::Optional,
                false,
            ),
        ];
        shared[2].1.dependency_rto_minutes = Some(120);
        let r = dependency_analysis(&data(&s, &els, &shared, &[]));
        let reasons: Vec<_> = r
            .single_points_of_failure
            .iter()
            .map(|x| (x.target.as_str(), x.reason))
            .collect();
        assert!(reasons.contains(&("Payment API", "shared_critical_dependency")));
        assert!(reasons.contains(&("Mail relay", "critical_without_dr_plan")));
        assert_eq!(reasons.len(), 2);
        assert_eq!(r.rto_conflicts.len(), 1);
        assert_eq!(r.rto_conflicts[0].dependency_rto_minutes, 120);
    }

    #[test]
    fn strategy_gap_uses_element_then_service_objective() {
        let s = service();
        let e = el("db", Some(20));
        let els = vec![e.clone()];
        let mk = |rto, element| {
            (
                Uuid::new_v4(),
                StrategyInput {
                    name: "s".into(),
                    description: String::new(),
                    strategy_type: crate::dr::StrategyType::BackupRestore,
                    disruption_ids: vec![],
                    element_id: element,
                    estimated_rto_minutes: rto,
                    estimated_rpo_minutes: None,
                    implementation: Implementation::Planned,
                    last_tested_on: None,
                },
            )
        };
        let strategies = vec![mk(Some(30), Some(e.0)), mk(Some(30), None), mk(None, None)];
        let c = strategy_checks(&data(&s, &els, &[], &strategies));
        assert_eq!((c[0].status, c[0].rto_gap_minutes), ("gap", Some(10)));
        assert_eq!((c[1].status, c[1].rto_gap_minutes), ("meets", Some(-30)));
        assert_eq!(c[2].status, "no_objective");
    }

    #[test]
    fn compliance_starts_open_and_the_gate_needs_an_approved_runbook() {
        let s = service();
        let d = data(&s, &[], &[], &[]);
        let c = compliance(&d);
        assert_eq!(c.len(), 21);
        assert_eq!(c.iter().filter(|r| r.standard == "ISO 22301").count(), 7);
        assert!(c.iter().any(|r| r.status == "open"));
        assert!(approval_gate(&d).is_err());
    }

    #[test]
    fn catalog_suggests_what_is_missing_and_handbook_is_plain_text() {
        let existing = vec![(
            Uuid::new_v4(),
            DisruptionInput {
                name: "ransomware".into(),
                description: String::new(),
                category: Category::CyberAttack,
                likelihood: 2,
                impact: 2,
                decision: Decision::Undecided,
            },
        )];
        let s = suggestions(&existing);
        assert_eq!(s.len(), CATALOG.len() - 1);
        assert!(!s.iter().any(|t| t.id == "ransomware"));

        let svc = service();
        let e = el("db | primary", Some(30));
        let els = vec![e];
        let md = handbook(&data(&svc, &els, &[], &[]));
        assert!(md.starts_with("# Disaster recovery plan: ERP"));
        assert!(md.contains("db \\| primary"));
        assert!(md.contains("## 9. Readiness"));
    }
}
