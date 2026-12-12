//! Signed outbound webhooks (ADR 0028): signing, event queuing and the delivery worker.
//!
//! Events are queued in the request that causes them ([`queue`]) and sent by a worker
//! ([`deliver_due`], run by [`spawn_worker`]), so a slow or broken receiver never delays a
//! request. Each delivery is signed with the webhook's secret and goes through the SSRF guard
//! of `egress`.

use std::time::Duration;

use chrono::Utc;
use hmac::{Hmac, Mac};
use serde_json::{json, Value};
use sha2::Sha256;
use uuid::Uuid;

use crate::egress;
use crate::AppState;

/// Events a webhook may subscribe to, and `ping`, which only a test sends.
pub const EVENTS: [&str; 4] = [
    "testCases.generated",
    "results.imported",
    "proposal.decided",
    "reminder.due",
];
pub const PING: &str = "ping";

/// Seconds to wait before attempt 2, 3, 4 and 5.
const BACKOFF: [i64; 4] = [60, 300, 1_800, 7_200];
/// Deliveries claimed per worker round.
const BATCH: i64 = 20;
/// How long finished deliveries are kept.
const KEEP_DAYS: u32 = 30;

/// A new signing secret: `whsec_` and 256 random bits.
pub fn generate_secret() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the OS random number generator failed");
    let mut s = String::from("whsec_");
    for b in bytes {
        s.push_str(&format!("{b:02x}"));
    }
    s
}

/// `v1=` + HMAC-SHA256 over `"{timestamp}.{body}"`, in hex.
pub fn signature(secret: &str, timestamp: i64, body: &[u8]) -> String {
    let mut mac =
        Hmac::<Sha256>::new_from_slice(secret.as_bytes()).expect("HMAC takes any key length");
    mac.update(timestamp.to_string().as_bytes());
    mac.update(b".");
    mac.update(body);
    let tag = mac.finalize().into_bytes();
    let mut hex = String::with_capacity(tag.len() * 2);
    for b in tag {
        hex.push_str(&format!("{b:02x}"));
    }
    format!("v1={hex}")
}

/// The body of a delivery: ids and counts only, never names or text of the model.
pub fn envelope(event: &str, project_id: Uuid, data: Value) -> Value {
    json!({
        "id": Uuid::new_v4(),
        "event": event,
        "createdAt": Utc::now(),
        "projectId": project_id,
        "data": data,
    })
}

/// Queues `event` for the project's subscribed webhooks. A failure is logged and never fails the
/// request that caused the event.
pub async fn queue(state: &AppState, project_id: Uuid, event: &str, data: Value) {
    let payload = envelope(event, project_id, data);
    if let Err(e) = state.store.queue_event(project_id, event, &payload).await {
        tracing::error!(error = %e, event, "cannot queue webhook event");
    }
}

fn retry_in(attempts: i32) -> i64 {
    BACKOFF
        .get((attempts.max(1) - 1) as usize)
        .copied()
        .unwrap_or(*BACKOFF.last().unwrap_or(&7_200))
}

/// Sends the deliveries that are due; returns how many were attempted.
pub async fn deliver_due(state: &AppState) -> usize {
    let due = match state.store.claim_due_deliveries(BATCH).await {
        Ok(d) => d,
        Err(e) => {
            tracing::error!(error = %e, "cannot claim webhook deliveries");
            return 0;
        }
    };
    let n = due.len();
    for d in due {
        let outcome = send_one(state, &d).await;
        let (ok, status, error) = match &outcome {
            Ok(status) if (200..300).contains(status) => (true, Some(i32::from(*status)), None),
            Ok(status) => (
                false,
                Some(i32::from(*status)),
                Some(format!("the receiver answered {status}")),
            ),
            Err(e) => (false, None, Some(e.clone())),
        };
        // Sizes and outcome only: neither the URL nor the payload is logged.
        tracing::info!(delivery = %d.id, attempt = d.attempts, ok, "webhook delivery");
        if let Err(e) = state
            .store
            .record_delivery(d.id, ok, status, error.as_deref(), retry_in(d.attempts))
            .await
        {
            tracing::error!(error = %e, "cannot record webhook delivery");
        }
    }
    n
}

async fn send_one(state: &AppState, d: &tm_storage::DueDelivery) -> Result<u16, String> {
    let secret = state
        .secrets
        .open(&d.secret.0, &d.secret.1)
        .map_err(|_| "the signing secret cannot be read; rotate it".to_owned())?;
    let body = serde_json::to_vec(&d.payload).map_err(|e| e.to_string())?;
    let timestamp = Utc::now().timestamp();
    let headers = [
        ("x-tm-event", d.event.clone()),
        ("x-tm-delivery", d.id.to_string()),
        (
            "x-tm-signature",
            format!("t={timestamp},{}", signature(&secret, timestamp, &body)),
        ),
        ("user-agent", "TestModeller-Webhook/1".to_owned()),
    ];
    egress::post(&d.url, &headers, body, state.egress)
        .await
        .map(|s| s.status)
}

/// Runs the delivery worker: every few seconds, send what is due; once a day, drop old rows.
pub fn spawn_worker(state: AppState) {
    tokio::spawn(async move {
        if let Ok(n) = state.store.requeue_interrupted_deliveries().await {
            if n > 0 {
                tracing::warn!(count = n, "requeued interrupted webhook deliveries");
            }
        }
        let mut tick = tokio::time::interval(Duration::from_secs(5));
        let mut rounds: u64 = 0;
        loop {
            tick.tick().await;
            while deliver_due(&state).await == BATCH as usize {}
            rounds += 1;
            if rounds.is_multiple_of(17_280) {
                let _ = state.store.purge_deliveries(KEEP_DAYS).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_signature_is_a_known_hmac_and_depends_on_every_input() {
        // HMAC-SHA256("secret", "1700000000.{\"a\":1}"), computed with Python's hmac module.
        let s = signature("secret", 1_700_000_000, br#"{"a":1}"#);
        assert_eq!(
            s,
            "v1=49f24e537407743fa4a0242bb63b94b9a47ee99cbbe071ccd8a22550ae411686"
        );
        assert_eq!(s, signature("secret", 1_700_000_000, br#"{"a":1}"#));
        assert_ne!(s, signature("other", 1_700_000_000, br#"{"a":1}"#));
        assert_ne!(s, signature("secret", 1_700_000_001, br#"{"a":1}"#));
        assert_ne!(s, signature("secret", 1_700_000_000, br#"{"a":2}"#));
    }

    #[test]
    fn secrets_are_long_random_and_retries_back_off() {
        let (a, b) = (generate_secret(), generate_secret());
        assert!(a.starts_with("whsec_") && a.len() == 6 + 64);
        assert_ne!(a, b);
        assert_eq!(
            [
                retry_in(1),
                retry_in(2),
                retry_in(3),
                retry_in(4),
                retry_in(9)
            ],
            [60, 300, 1_800, 7_200, 7_200]
        );
    }
}
