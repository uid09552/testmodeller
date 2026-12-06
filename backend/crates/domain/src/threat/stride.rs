//! STRIDE per element (09-threat-modeling.md, "STRIDE method").
//!
//! The matrix lists every component and data flow against the six STRIDE categories. Which
//! categories apply to which kind of element follows the classic STRIDE-per-element table
//! (external entities: S, R; processes: all six; data stores: T, R, I, D; data flows: T, I, D).
//! A cell reads from the threats of the threat model; the only thing stored is a decision
//! that a category does not apply to an element, with its reason. Nothing here is persisted.

use uuid::Uuid;

use super::arch::{layer, Architecture};
use super::{ArchComponentType, ArchLayer, StrideCategory, TargetKind, Threat, ThreatStatus};

/// The categories in the fixed order of the matrix.
pub const CATEGORIES: [StrideCategory; 6] = [
    StrideCategory::Spoofing,
    StrideCategory::Tampering,
    StrideCategory::Repudiation,
    StrideCategory::InformationDisclosure,
    StrideCategory::DenialOfService,
    StrideCategory::ElevationOfPrivilege,
];

/// The kind of element in the STRIDE-per-element sense.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ElementClass {
    /// A person or system outside the model's control.
    ExternalEntity,
    /// Something that runs code.
    Process,
    /// Something that keeps data.
    DataStore,
    /// A data flow.
    DataFlow,
}

impl ElementClass {
    /// Wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::ExternalEntity => "external-entity",
            Self::Process => "process",
            Self::DataStore => "data-store",
            Self::DataFlow => "data-flow",
        }
    }

    /// Whether `category` applies to this kind of element.
    pub fn applies(self, category: StrideCategory) -> bool {
        use StrideCategory as C;
        match self {
            Self::ExternalEntity => matches!(category, C::Spoofing | C::Repudiation),
            Self::Process => true,
            Self::DataStore => !matches!(category, C::Spoofing | C::ElevationOfPrivilege),
            Self::DataFlow => matches!(
                category,
                C::Tampering | C::InformationDisclosure | C::DenialOfService
            ),
        }
    }
}

/// The class of a component type: people, external systems and third-party SaaS are external
/// entities, the data layer is data stores, everything else runs code.
pub fn class_of(t: ArchComponentType) -> ElementClass {
    if t == ArchComponentType::ThirdPartySaas {
        return ElementClass::ExternalEntity;
    }
    match layer(t) {
        ArchLayer::External => ElementClass::ExternalEntity,
        ArchLayer::Data => ElementClass::DataStore,
        _ => ElementClass::Process,
    }
}

/// Version of the prompt questions of the walkthrough; raise it when a question changes (ADR 0050).
pub const QUESTIONS_VERSION: u32 = 1;

/// The question the walkthrough asks for a category of a kind of element, `None` where the
/// STRIDE-per-element table does not apply the category.
pub fn question(class: ElementClass, category: StrideCategory) -> Option<&'static str> {
    use ElementClass as E;
    use StrideCategory as C;
    if !class.applies(category) {
        return None;
    }
    Some(match (class, category) {
        (E::DataFlow, C::Tampering) => "Can the data be changed on the way, or can the flow be redirected or replayed?",
        (E::DataFlow, C::InformationDisclosure) => "Can someone who is not meant to read the data observe it on the way?",
        (E::DataFlow, C::DenialOfService) => "Can the flow be blocked, flooded or slowed so the target no longer gets its data?",
        (E::ExternalEntity, C::Spoofing) => "Can someone pretend to be this person or system?",
        (E::ExternalEntity, C::Repudiation) => "Can this person or system deny what it did, without a way to prove it?",
        (E::DataStore, C::Tampering) => "Can the stored data be changed by someone who is not allowed to?",
        (E::DataStore, C::Repudiation) => "Can changes to the stored data happen without a record of who made them?",
        (E::DataStore, C::InformationDisclosure) => "Can someone read data they are not allowed to see?",
        (E::DataStore, C::DenialOfService) => "Can the store be made unavailable, full or too slow?",
        (E::Process, C::Spoofing) => "Can something else pretend to be this process, or can it be tricked into trusting a fake caller?",
        (E::Process, C::Tampering) => "Can its code, its configuration or the data it handles be changed?",
        (E::Process, C::Repudiation) => "Can an action be taken through it without a record of who did it?",
        (E::Process, C::InformationDisclosure) => "Can it leak data, for example through errors, logs or side channels?",
        (E::Process, C::DenialOfService) => "Can it be made to stop or to slow down for everyone?",
        (E::Process, C::ElevationOfPrivilege) => "Can someone make it do more than they are allowed to?",
        _ => return None,
    })
}

/// A recorded decision that a category does not apply to an element.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NotApplicable {
    /// Id of the decision.
    pub id: Uuid,
    /// Component or flow.
    pub kind: TargetKind,
    /// Its id.
    pub target_id: Uuid,
    /// The category.
    pub category: StrideCategory,
    /// Why; never empty for "not applicable", an optional note for "considered".
    pub reason: String,
    /// The analyst looked at the cell and found no threat, as opposed to "does not apply".
    pub considered: bool,
}

/// What a cell says.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CellState {
    /// Nobody has looked at it.
    NotConsidered,
    /// Only suggested (rule) threats, not yet confirmed.
    Candidate,
    /// At least one open threat.
    Open,
    /// Threats exist and all are mitigated or accepted.
    Mitigated,
    /// Decided not to apply, with a reason.
    NotApplicable,
    /// Walked through and no threat found.
    Considered,
}

impl CellState {
    /// Wire name.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NotConsidered => "not-considered",
            Self::Candidate => "candidate",
            Self::Open => "open",
            Self::Mitigated => "mitigated",
            Self::NotApplicable => "not-applicable",
            Self::Considered => "considered",
        }
    }
}

/// One cell: an element and a category.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Cell {
    /// The category.
    pub category: StrideCategory,
    /// Whether the category applies to this kind of element (the STRIDE-per-element table).
    pub applicable: bool,
    /// State.
    pub state: CellState,
    /// Threats (not dismissed) of this category that target the element, by number.
    pub threat_ids: Vec<Uuid>,
    /// The "not applicable" decision, if there is one.
    pub decision: Option<(Uuid, String, bool)>,
}

/// One row: an element with its six cells.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Row {
    /// Component or flow.
    pub kind: TargetKind,
    /// Its id.
    pub id: Uuid,
    /// Component name, or "source → target" for a flow.
    pub name: String,
    /// Class.
    pub class: ElementClass,
    /// Six cells in [`CATEGORIES`] order.
    pub cells: Vec<Cell>,
}

/// The matrix and how much of it is covered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Matrix {
    /// Components by name, then flows by name.
    pub rows: Vec<Row>,
    /// Cells the standard applies to.
    pub applicable: usize,
    /// Of those, cells that are not `NotConsidered`.
    pub considered: usize,
}

/// Builds the matrix from the architecture, the threats and the stored decisions.
pub fn matrix(arch: &Architecture, threats: &[Threat], decisions: &[NotApplicable]) -> Matrix {
    let name_of = |id: Uuid| {
        arch.components
            .iter()
            .find(|c| c.audit.id == id)
            .map_or_else(|| "?".to_owned(), |c| c.fields.name.clone())
    };
    let mut elements: Vec<(TargetKind, Uuid, String, ElementClass)> = arch
        .components
        .iter()
        .map(|c| {
            (
                TargetKind::Component,
                c.audit.id,
                c.fields.name.clone(),
                class_of(c.fields.component_type),
            )
        })
        .collect();
    elements.sort_by_key(|e| e.2.to_lowercase());
    let mut flows: Vec<_> = arch
        .flows
        .iter()
        .map(|f| {
            (
                TargetKind::Flow,
                f.audit.id,
                format!(
                    "{} → {}",
                    name_of(f.fields.source_id),
                    name_of(f.fields.target_id)
                ),
                ElementClass::DataFlow,
            )
        })
        .collect();
    flows.sort_by_key(|f| f.2.to_lowercase());
    elements.extend(flows);

    let (mut applicable, mut considered) = (0, 0);
    let rows = elements
        .into_iter()
        .map(|(kind, id, name, class)| {
            let cells = CATEGORIES
                .iter()
                .map(|&category| {
                    let mine: Vec<&Threat> = threats
                        .iter()
                        .filter(|t| {
                            t.fields.category == category
                                && t.fields.status != ThreatStatus::Dismissed
                                && t.fields
                                    .targets
                                    .iter()
                                    .any(|x| x.kind == kind && x.id == id)
                        })
                        .collect();
                    let decision = decisions
                        .iter()
                        .find(|d| d.kind == kind && d.target_id == id && d.category == category)
                        .map(|d| (d.id, d.reason.clone(), d.considered));
                    let state = if mine.iter().any(|t| t.fields.status == ThreatStatus::Open) {
                        CellState::Open
                    } else if mine
                        .iter()
                        .any(|t| t.fields.status == ThreatStatus::Candidate)
                    {
                        CellState::Candidate
                    } else if !mine.is_empty() {
                        CellState::Mitigated
                    } else if let Some(d) = &decision {
                        if d.2 {
                            CellState::Considered
                        } else {
                            CellState::NotApplicable
                        }
                    } else {
                        CellState::NotConsidered
                    };
                    let applies = class.applies(category);
                    if applies {
                        applicable += 1;
                        considered += usize::from(state != CellState::NotConsidered);
                    }
                    Cell {
                        category,
                        applicable: applies,
                        state,
                        threat_ids: mine.iter().map(|t| t.audit.id).collect(),
                        decision,
                    }
                })
                .collect();
            Row {
                kind,
                id,
                name,
                class,
                cells,
            }
        })
        .collect();
    Matrix {
        rows,
        applicable,
        considered,
    }
}

#[cfg(test)]
mod tests {
    use super::super::testutil::*;
    use super::*;
    use crate::threat::ThreatTarget;

    #[test]
    fn the_standard_table_decides_which_categories_apply() {
        use StrideCategory as C;
        let of = |c: ElementClass| CATEGORIES.iter().filter(|x| c.applies(**x)).count();
        assert_eq!(of(ElementClass::ExternalEntity), 2);
        assert_eq!(of(ElementClass::Process), 6);
        assert_eq!(of(ElementClass::DataStore), 4);
        assert_eq!(of(ElementClass::DataFlow), 3);
        assert!(ElementClass::DataStore.applies(C::Repudiation));
        assert!(!ElementClass::DataFlow.applies(C::Spoofing));
    }

    #[test]
    fn component_types_map_to_classes() {
        use ArchComponentType as T;
        assert_eq!(class_of(T::HumanUser), ElementClass::ExternalEntity);
        assert_eq!(class_of(T::ThirdPartySaas), ElementClass::ExternalEntity);
        assert_eq!(class_of(T::RelationalDatabase), ElementClass::DataStore);
        assert_eq!(class_of(T::Api), ElementClass::Process);
        assert_eq!(class_of(T::IdentityProvider), ElementClass::Process);
    }

    #[test]
    fn cells_read_threats_and_decisions_and_count_coverage() {
        let mut a = Architecture::default();
        let user = component(&mut a, "User", ArchComponentType::HumanUser, None);
        let db = component(&mut a, "DB", ArchComponentType::RelationalDatabase, None);
        let f = flow(&mut a, user, db);
        let mut open = threat_fields(ThreatTarget {
            kind: TargetKind::Component,
            id: db,
        });
        open.category = StrideCategory::Tampering;
        open.status = ThreatStatus::Open;
        let mut done = threat_fields(ThreatTarget {
            kind: TargetKind::Flow,
            id: f,
        });
        done.category = StrideCategory::Tampering;
        done.status = ThreatStatus::Mitigated;
        let mut dismissed = threat_fields(ThreatTarget {
            kind: TargetKind::Component,
            id: db,
        });
        dismissed.category = StrideCategory::Repudiation;
        dismissed.status = ThreatStatus::Dismissed;
        let threats = [threat(1, open), threat(2, done), threat(3, dismissed)];
        let na = NotApplicable {
            id: Uuid::new_v4(),
            kind: TargetKind::Component,
            target_id: user,
            category: StrideCategory::Repudiation,
            reason: "no accounts".into(),
            considered: false,
        };
        let m = matrix(&a, &threats, &[na]);
        let row = |n: &str| m.rows.iter().find(|r| r.name.starts_with(n)).unwrap();
        let cell =
            |r: &Row, c: StrideCategory| r.cells.iter().find(|x| x.category == c).unwrap().clone();
        assert_eq!(
            cell(row("DB"), StrideCategory::Tampering).state,
            CellState::Open
        );
        assert_eq!(
            cell(row("DB"), StrideCategory::Repudiation).state,
            CellState::NotConsidered,
            "a dismissed threat does not count"
        );
        assert_eq!(
            cell(row("User"), StrideCategory::Repudiation).state,
            CellState::NotApplicable
        );
        assert_eq!(
            cell(row("User"), StrideCategory::Spoofing).state,
            CellState::NotConsidered
        );
        assert!(!cell(row("User"), StrideCategory::Tampering).applicable);
        let flow_row = m.rows.iter().find(|r| r.kind == TargetKind::Flow).unwrap();
        assert_eq!(flow_row.name, "User → DB");
        assert_eq!(
            cell(flow_row, StrideCategory::Tampering).state,
            CellState::Mitigated
        );
        // User 2 + DB 4 + flow 3 applicable; considered: DB tampering, user repudiation, flow tampering.
        assert_eq!((m.applicable, m.considered), (9, 3));
    }

    #[test]
    fn candidates_are_shown_but_open_wins() {
        let mut a = Architecture::default();
        let api = component(&mut a, "API", ArchComponentType::Api, None);
        let t = |n, status| {
            let mut f = threat_fields(ThreatTarget {
                kind: TargetKind::Component,
                id: api,
            });
            f.category = StrideCategory::Spoofing;
            f.status = status;
            threat(n, f)
        };
        let only_candidate = matrix(&a, &[t(1, ThreatStatus::Candidate)], &[]);
        assert_eq!(only_candidate.rows[0].cells[0].state, CellState::Candidate);
        let both = matrix(
            &a,
            &[t(1, ThreatStatus::Candidate), t(2, ThreatStatus::Open)],
            &[],
        );
        assert_eq!(both.rows[0].cells[0].state, CellState::Open);
        assert_eq!(both.rows[0].cells[0].threat_ids.len(), 2);
    }
}
