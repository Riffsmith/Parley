# MVP scope boundary

The complete approved behaviour is in [requirements](requirements.md). Deliver one connected path: authenticate → open a shared workspace → edit a technical diagram → discuss an element → compare named revisions → record a decision → reload the outcome.

## Included simplifications

- One React/Vite application, one Fastify backend instance and PostgreSQL; pnpm workspaces, React Flow and WebSockets are mandatory.
- One light desktop-first theme. Small technical palette plus generic shapes, text and labels.
- Workspace owner and ordinary members; owner adds existing registered users by email. Links locate resources but confer no access.
- Server-authoritative element operations, last-accepted-write conflicts, in-memory presence, no offline editing.
- Named manual immutable snapshots and ID-based added/removed/modified comparison; simple title/explanation decisions.
- Network troubleshooting and architecture review reuse the same diagram and review model. Parley does not execute infrastructure changes.

## Excluded from this delivery

The [future roadmap](future-roadmap.md) is unscheduled. In particular: evidence and diagnostic records, live integrations, full C4, freehand drawing, grouping/frames/layers, undo/redo, restore, branching/merging, advanced diffs, guest sharing, enterprise roles, AI, audio/video, imports/exports and presentation/facilitation tools are not required. Do not add them to future session deliverables without user authorisation.

## Session 0 boundary

Only documentation, role definitions, tooling, app entry points, branded placeholder, environment conventions and minimal health/smoke verification are permitted. No application tables, feature migrations, authentication, workspace screens, diagram editing, WebSocket collaboration, comments, revisions or decisions are implemented in S0. No browser automation infrastructure or browser binaries may be installed.

Sessions are separately authorised. Finishing an assignment early never authorises starting the next. The external planning assistant receives the [latest report](../handover/latest-session-report.md) before preparing the next prompt.
