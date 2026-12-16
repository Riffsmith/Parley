# Interaction specifications

These behaviours implement the approved [requirements](../product/requirements.md); they are not implemented in Session 0. Technical acceptance is governed by [API contracts](../architecture/api-contracts.md) and [realtime protocol](../architecture/realtime-protocol.md).

## Authentication and navigation

Registration and login validate required fields before submission, then display server validation without discarding user input. Pending submission disables duplicate submits and shows a spinner while retaining the action label, following the [component state rule](design-system.md). Never reveal whether a login email exists. Logout waits for session invalidation, clears local protected state and returns to login; failure remains visible with retry. Workspace/diagram creation keeps its dialog open on failure and navigates only after successful creation.

Share opens a dialog containing the diagram link, current workspace members and an explanation that only members can open the link. Copy link confirms clipboard success or offers selectable text if unavailable. In that future Share dialog, only the owner sees Add existing user by email and members see the owner-contact explanation. The S2C workspace Members register is a different surface: the owner sees Add member there, while regular members see the real member list only, with no disabled or explanatory add control. No public access toggle or permission hierarchy is shown.

## Editor controls

| Control          | Planned behaviour                                                                                                                                                               |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Breadcrumb       | Return to the workspace; warn if acknowledged save is still pending and explain that pending edits may be lost                                                                  |
| Diagram title    | Display current name; rename through an explicit validated edit action when diagram management is implemented                                                                   |
| Save status      | Display server-confirmed state, not a decorative Save button; edits persist automatically                                                                                       |
| Collaborators    | Initials/name list and online count; reveal names on focus/click; no follow-presenter action                                                                                    |
| Select           | Select a node/edge; background click clears selection; Escape cancels a tool or pending connection                                                                              |
| Components       | Open palette: router, switch, firewall, server, database, API service; choose then click canvas to place, or use Add at centre for a keyboard path                              |
| Shapes           | Rectangle and ellipse options; choose and place like a node                                                                                                                     |
| Text             | Place a text node and focus its label field in Properties                                                                                                                       |
| Connect          | Select source then target node; alternatively drag between handles; reject invalid endpoints with an explanation; Properties offers source/target choices for keyboard creation |
| Properties       | Edit label and the small supported style set; apply validated changes on explicit Apply, retaining unsent input on failure; type is established on creation                     |
| Delete element   | Delete selected node/edge via Properties or Delete key outside text inputs; confirm node deletion with connected-edge count and preserved-comment explanation                   |
| Zoom − / +       | Adjust viewport around its centre; display actual percentage                                                                                                                    |
| Fit view         | Fit current document elements; no-op with explanatory disabled state for an empty document                                                                                      |
| Revisions        | Open named snapshot list, create snapshot, read-only retrieval or basic comparison                                                                                              |
| Connection state | Text indicator; disconnected state offers Retry; no unsupported connection settings                                                                                             |

Node movement is fluid locally; completed drags submit a durable operation. Pointer movement may inform ephemeral presence but must not create database writes on every frame. Nodes/edges retain stable identifiers through edits. Deleting a node also removes its connected edges atomically; affected discussions remain accessible with deleted/unavailable anchor labels. Do not offer undo/redo unless a later session explicitly authorises and defines it.

S3B implements a deliberately smaller editor than the full table above: one generic Add node action, move/connect/select/delete, pan/zoom and an explicit Save button. There is no autosave, palette, property inspector or realtime connection state in S3B. The Save status still means server-confirmed only: a 200 with the next version is Saved, a rejection is Not saved, and unsaved work is kept for a deliberate retry or confirmed discard. The automatic-persistence and collaborative rows describe later sessions.

S4A replaces the generic Add node action with a compact strip of six device stencils, rectangle, ellipse and text. Click a button or activate it with Enter or Space to place the element near the visible canvas center at the current pan and zoom. Successive elements have a bounded offset. Placement leaves keyboard focus and selection in place. The buttons are disabled while the viewport initializes, while saving or at the shared node limit. Each device uses a distinct glyph and readable label. Shapes use their stored geometry and text uses a plain label. All elements retain left and right connection handles and use the existing explicit Save flow.

S4B adds a Properties rail beside the canvas. At narrow widths Properties follows the canvas. A single selected node exposes type and label (Text for a text node), Shape for a generic shape, and Border color for devices and shapes. A single connection exposes label and Line color. Default removes an explicit color, and an unfamiliar stored token stays in the draft until the user changes it. Empty node labels keep the stencil's display fallback. Clearing a connection label removes the optional value, and whitespace-only labels show no badge. Selection and focus leave the saved document untouched. Supported edits update the canvas draft as the user types or chooses a value. The explicit version-checked Save commits the draft, and fields are disabled while Save is pending. Tab and Enter can select a canvas element, F2 focuses its label with the caret at the end, and Back to canvas returns focus to the canvas. Delete and Backspace inside Properties stay with the field.

Only acknowledged mutations are Saved. While operations are pending, show Saving…; a rejection shows Not saved and the relevant reason. Concurrent remote changes update the canvas without resetting the local viewport. A remote change to the element currently being edited should show an inline notice and refresh the committed value; retain the user's unsent text as a draft until they Apply or discard it. Last accepted property writes follow the server contract; no suggestion of edit locks.

S6B replaces the explicit Save button on the live diagram route with live collaboration status: Connecting, Live, Saving, Saved, Not saved/conflict, Not confirmed, Offline and Out of sync. Palette, drag-end moves, connections, deletion and Properties edits submit the seven S5A operations over the socket only; there is no HTTP Save fallback. Durable edits are disabled until the authoritative snapshot is ready and while out of sync, while pan, zoom and selection remain usable. Label typing stays local until Enter (without Shift) or blur; select controls commit as completed changes. A failed label edit keeps the typed text visible with error feedback. Unconfirmed operations stay visible with a count; denial, conflict, close or resync-required exposes an explicit Resync or Reconnect action and never replays unknown outcomes automatically. A fresh snapshot reconciles to the authoritative graph with a visible notice for dropped unconfirmed work. Leaving warns only for unconfirmed operations or dirty property text, not for selection or viewport changes.

S7A adds bounded automatic recovery for transient connection failures. The status shows Reconnecting with the attempt count; the last confirmed graph stays visible read-only with pan, zoom and selection available while durable edits remain disabled. After bounded attempts are exhausted, an Offline state offers a manual Retry action. Expired sessions, denied joins, oversized/protocol closes and out-of-sync/malformed frames are not retried automatically; version gaps keep the documented explicit Resync action. A fresh snapshot reconciles local work into a separate record: acknowledged edits whose broadcasts were missed settle when the snapshot includes their committed version; sent edits with unknown outcomes are never inferred from similarity and never replayed; never-sent queued edits and dirty inspector text are kept where safe. The interface shows a concise recovery notice with an explicit Dismiss action and does not overlay uncertain edits on the recovered graph; the leave warning remains until unconfirmed work is dismissed or superseded. Presence remains S7B work.

## Contextual review

- **Comments:** select a node or edge, open Comments and choose New thread. Show anchor label/type, author and timestamp. Posting preserves the draft until acknowledgement. Replies append to the thread. Resolve moves it into the resolved filter with a clear badge. Reopening is not required; do not show the action unless authorised. Clicking a live anchor selects/focuses it without changing its ID. Deleted anchors show the last known label and “Element deleted”; their thread remains readable and replyable.
- **Revisions:** Save named revision opens a required-name dialog and waits for pending document operations to settle. The server snapshot/version is authoritative. On success show the saved name and version. Retrieval is visibly read-only, with editing/palette actions absent or disabled and explained. Compare requires two revisions from this diagram; show counts and added/removed/modified element lists. A modified element row lists changed supported fields; ordering-only differences do not count as edits. No restore, branch or advanced visual-diff controls.
- **Decision notes:** Decisions tab lists title, author, time and optional revision reference. Add decision requires title and explanation; revision defaults to none. Submitted records remain visible after reload. Selecting a revision reference opens its read-only view. Formal approval, voting, assigned actions and decision lifecycle controls are absent.

## Loading and failure states

| State                 | Required visible behaviour                                                                                                    |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| Initial load          | Layout-sized placeholders and a loading label; editing unavailable until authoritative document arrives                       |
| Empty document        | Quiet instruction to add a component, shape or text; palette remains available                                                |
| Request failure       | Inline actionable message with Retry; preserve forms and drafts where safe                                                    |
| Access denied         | Explain missing workspace access and offer dashboard navigation; reveal no diagram content                                    |
| Session expired       | Explain sign-in is required; stop mutations and route to login without claiming pending changes were saved                    |
| Connecting            | Connection text, loading state and no editing until room/document ready                                                       |
| Disconnected          | Persistent banner: editing paused; show count of unacknowledged changes and retain them in memory only                        |
| Reconnecting          | Retry/backoff indication; fetch authoritative state and reconcile acknowledged/duplicate operations before enabling editing   |
| Invalid operation     | Revert rejected optimistic change to authoritative data; explain affected element and allow a fresh deliberate edit           |
| Database save failure | Not saved state; keep authoritative last-saved state and pending draft distinction; never broadcast a successful durable save |

Offline editing and durable offline queues are outside scope. Do not silently drop unacknowledged operations or replay them as new IDs; follow the protocol's deduplication and resynchronization rules. A rejected operation may require the user to reapply their intent after refresh.

## Keyboard and accessibility

Use native form semantics, labels and headings. Tab order follows top navigation → toolbar → canvas → inspector → status controls; provide a Skip to canvas/inspector mechanism. Enter/Space activates controls. Escape cancels transient tools/dialogs and returns focus. Delete is disabled as a shortcut while an input, textarea or editable field owns focus. Accessible primitives must handle dialog focus and keyboard tabs/menus. Keep visible focus, readable status text and reduced motion. Basic keyboard canvas access and form-based edits belong to UI quality; an advanced alternative workspace representation remains future scope.

## Owner-assisted verification

Agents must not open/control browsers, run browser automation, install browser binaries, capture screenshots or claim visual inspection. Only review screenshots supplied by the owner. For each implemented session, supply a bounded manual checklist with its actual commands, routes, data and expected results; do not ask the owner to test future screens.

For Session 0 only: run `pnpm install`, then `pnpm dev`; open the frontend address printed by Vite (normally `http://127.0.0.1:5173/`). No accounts or sample data are required. Confirm the branded setup placeholder is readable and does not imply that product features are available. Supply one screenshot of that page at approximately 1280×800 if visual review is requested. The final session report must use the actual verified commands and port.

Later assignments should request only relevant evidence: authentication form validation, dashboard empty/populated state, or the particular editor/review panel changed. Collaboration acceptance belongs to the owner using two independent browser profiles/accounts; agents can additionally run programmatic WebSocket tests. A visual fix stays `IMPLEMENTED_AWAITING_USER_VERIFICATION` until the owner confirms the updated interface.

### Live presence

The editor header shows connected display names and identifies the current account with “you”. Remote cursor labels and colored node outlines or edge highlights are passive. Move the pointer away from the canvas or leave it idle for five seconds to hide its cursor. Clearing a selection removes the highlights. A disconnected or out-of-sync editor clears its presence view until an authorized join completes.
