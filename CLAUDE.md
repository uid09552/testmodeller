# CLAUDE.md

@AGENTS.md

## UI work

Any change in `frontend/` must follow @DESIGN.md (Siemens iX design system,
https://ix.siemens.io/). Read it before writing UI code. In short:

- Use an iX component (`IxModule` from `@siemens/ix-angular`, lazy-loaded) wherever one exists;
  do not hand-build controls, modals, toasts, menus or tabs.
- Style only with `--si-sys-*` tokens and `typography-*` classes: no hex/rgb
  colours, px font sizes or new custom tokens.
- Icons from `@siemens/ix-icons`; overlays via `ModalService` / `ToastService`.
- Works in both `dark` and `light` colour schemas; labelled, keyboard-operable,
  status never colour-only; one primary button per view.
- Run the review checklist at the end of `DESIGN.md` before calling it done.
- UX principles, writing rules and the closing verification summary are in @UX_AGENT.md;
  delegate UI work and UX reviews to the `ux` agent (`.claude/agents/ux.md`).

## Disaster recovery

A project is an IT service (@docs/adr/0033-project-is-the-it-service.md). Before changing the Disaster
recovery area read the OKF bundle @docs/disaster-recovery/README.md (NIST SP 800-34, BSI 200-4, guide
implementation) and the spec @docs/specification/10-disaster-recovery.md, and use the `disaster-recovery`
skill. The contract is `docs/specification/openapi-dr.yaml`. Keep @docs/guides/disaster-recovery-guide.md and
FR-100 to FR-116 in step with behaviour.
