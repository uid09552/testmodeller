//! Tags on every kind of element and their search (ADR 0046). Requires Docker.

use testcontainers::runners::AsyncRunner;
use testcontainers::ImageExt;
use testcontainers_modules::postgres::Postgres;
use tm_domain::threat::{ThreatModelFields, Thresholds};
use tm_domain::{ModelGraph, Origin, State, StateKind, TestCaseData, TestCaseStatus};
use tm_storage::{FeatureFields, ModelMeta, NamedFields, SearchType, Store};
use uuid::Uuid;

fn tags(list: &[&str]) -> Option<Vec<String>> {
    Some(list.iter().map(|t| (*t).to_owned()).collect())
}

fn named(name: &str, list: Option<Vec<String>>) -> NamedFields {
    NamedFields {
        name: name.into(),
        description: None,
        tags: list,
    }
}

fn graph() -> ModelGraph {
    ModelGraph {
        variables: vec![],
        states: vec![State {
            id: Uuid::new_v4(),
            name: "S".into(),
            description: None,
            kind: StateKind::Initial,
            position: None,
            requirements: Vec::new(),
            shared_state: None,
        }],
        transitions: vec![],
    }
}

#[tokio::test]
async fn every_element_kind_keeps_its_tags_and_search_finds_them() {
    let db = Postgres::default()
        .with_tag("17-alpine")
        .start()
        .await
        .unwrap();
    let url = format!(
        "postgres://postgres:postgres@{}:{}/postgres",
        db.get_host().await.unwrap(),
        db.get_host_port_ipv4(5432).await.unwrap()
    );
    let store = Store::connect(&url, 4).await.unwrap();

    // Project: set on create, kept when an update leaves them out, cleared by an empty list.
    let project = store
        .create_project("t", named("P", tags(&["payments"])))
        .await
        .unwrap();
    assert_eq!(project.tags, vec!["payments"]);
    let id = project.audit.id;
    let p = store
        .update_project(id, 1, named("P2", None))
        .await
        .unwrap();
    assert_eq!(p.tags, vec!["payments"], "omitted tags are kept");
    let p = store
        .update_project(id, 2, named("P2", tags(&[])))
        .await
        .unwrap();
    assert!(p.tags.is_empty(), "an empty list clears them");
    store
        .update_project(id, 3, named("P2", tags(&["regulated"])))
        .await
        .unwrap();
    assert_eq!(store.get_project(id).await.unwrap().tags, vec!["regulated"]);

    // Component.
    let component = store
        .create_component(id, named("C", tags(&["backend"])))
        .await
        .unwrap();
    assert_eq!(component.tags, vec!["backend"]);
    let cid = component.audit.id;
    let c = store
        .update_component(cid, 1, named("C", None))
        .await
        .unwrap();
    assert_eq!(c.tags, vec!["backend"]);

    // Feature (had tags before this change; search now covers them with the rest).
    let feature = store
        .create_feature(
            cid,
            FeatureFields {
                name: "F".into(),
                description: None,
                scenario_description: None,
                tags: tags(&["checkout"]),
            },
        )
        .await
        .unwrap();
    let fid = feature.audit.id;

    // Model: create with tags, patch keeps them, duplicate copies them.
    let model = store
        .create_model(
            fid,
            "M",
            ModelMeta {
                tags: tags(&["release-2"]),
                ..Default::default()
            },
            &graph(),
        )
        .await
        .unwrap();
    assert_eq!(model.summary.tags, vec!["release-2"]);
    let mid = model.summary.audit.id;
    let s = store
        .update_model_meta(
            mid,
            model.summary.audit.version,
            ModelMeta {
                description: Some("d".into()),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(
        s.tags,
        vec!["release-2"],
        "an update without tags keeps them"
    );
    let s = store
        .update_model_meta(
            mid,
            s.audit.version,
            ModelMeta {
                tags: tags(&["release-3", "smoke"]),
                ..Default::default()
            },
        )
        .await
        .unwrap();
    assert_eq!(s.tags, vec!["release-3", "smoke"]);
    let copy = store.duplicate_model(mid, None, None).await.unwrap();
    assert_eq!(copy.summary.tags, vec!["release-3", "smoke"]);
    let listed = store.list_models(fid).await.unwrap();
    assert!(listed.iter().all(|m| m.tags == vec!["release-3", "smoke"]));

    // Restoring an old version leaves tags alone (they are not part of a snapshot).
    let restored = store.restore_model_version(mid, 1).await.unwrap();
    assert_eq!(restored.summary.tags, vec!["release-3", "smoke"]);

    // Test case.
    let tc = store
        .create_test_case(
            fid,
            &TestCaseData {
                name: "Pay".into(),
                description: None,
                preconditions: None,
                priority: None,
                status: TestCaseStatus::Draft,
                tags: vec!["nightly".into()],
                steps: vec![],
                implementation_url: None,
                backlog_url: None,
                data_table: None,
            },
            Origin::Manual,
            &[],
            &[],
        )
        .await
        .unwrap();
    assert_eq!(tc.data.tags, vec!["nightly"]);

    // Threat model: set on create, replaced by an update.
    let tm = store
        .create_threat_model(
            id,
            ThreatModelFields {
                name: "TM".into(),
                tags: vec!["pci".into()],
                ..Default::default()
            },
            Thresholds::default(),
        )
        .await
        .unwrap();
    assert_eq!(tm.fields.tags, vec!["pci"]);
    let tm = store
        .update_threat_model(
            tm.audit.id,
            tm.audit.version,
            ThreatModelFields {
                name: "TM".into(),
                tags: vec!["pci".into(), "gdpr".into()],
                ..Default::default()
            },
            tm.thresholds.clone(),
        )
        .await
        .unwrap();
    assert_eq!(
        store
            .get_threat_model(tm.audit.id)
            .await
            .unwrap()
            .fields
            .tags,
        vec!["pci", "gdpr"]
    );

    // Search finds each kind by a tag (substring, ignoring case), nothing for an unused tag.
    let hit = |hits: &[tm_storage::SearchHit], kind: SearchType, id: Uuid| {
        hits.iter().any(|h| h.hit_type == kind && h.id == id)
    };
    let by = |q: &'static str| {
        let store = store.clone();
        async move { store.search(id, q, &[]).await.unwrap() }
    };
    assert!(hit(&by("BACKEND").await, SearchType::Component, cid));
    assert!(hit(&by("checkout").await, SearchType::Feature, fid));
    assert!(hit(&by("release-3").await, SearchType::Model, mid));
    assert!(hit(
        &by("release-3").await,
        SearchType::Model,
        copy.summary.audit.id
    ));
    assert!(hit(&by("nightly").await, SearchType::TestCase, tc.audit.id));
    assert!(by("no-such-tag").await.is_empty());
    // A project's own tags are not part of this project-scoped search.
    assert!(by("regulated").await.is_empty());
}
