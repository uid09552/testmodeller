---
title: Notifications centre and reminders
type: adr
status: accepted
date: 2026-12-12
tags: [notifications, reminders, webhooks, api]
related: [0028-signed-webhooks.md, 0005-jwt-auth-and-tenancy.md]
---

# ADR 0081: Notifications centre and reminders

## Context

Accepted threats expire (at most 3 years), DR action items go overdue and AI proposals wait, but each lives on its own
page (#159, #165).

## Decision

- **Computed, not stored.** `GET /me/notifications` reads the data of the caller's tenant each time: threats with
  `status = accepted` whose acceptance ends within 30 days or is over, DR action items not done and past their due date,
  and projects with pending proposals. Counts are therefore live and cannot drift. Only the **read state** is stored
  (`notification_reads`, per tenant and user, keyed by thing and date, so a new due date is a new notification; reads
  older than 180 days are dropped).
- **Per owner.** An owner is free text (`riskOwner`, the action's `owner`), so `?mine=true` compares it with the caller's
  `sub`, ignoring case. Without it, a user sees the whole tenant, as everywhere else in the tool.
- **Own account.** The paths are below `/me`, like API keys: any role may read and mark read, and marking is not a
  change to a plan, so it is not in the audit log.
- **Reminder.** A worker checks hourly; per project it queues the webhook event `reminder.due` (`expiringAcceptances`,
  `overdueActions`) once a day (`reminder_runs`, so a restart or a second instance does not repeat it). The delivery is
  ids and counts only, like the other events (ADR 0028); the in-app list may show titles, because the user can open them.
- **No email.** There is no mail service in the product, so there is no per-user email setting; a mail channel would
  need a transport, a verified address per user and a bounce policy, and is a separate decision. A webhook can feed one.
- **Not included.** "Failed gates": the plan has no gate that can fail after the fact; the approval gate answers 409
  when it is pressed. Add it with its own kind when a gate is stored.

## Consequences

- API additions: `/me/notifications`, `/me/notifications/read`, the event `reminder.due` (`openapi.yaml`, `05-api.md`).
- The bell polls once a minute and when the window gets focus; push is a later option.
