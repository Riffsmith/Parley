# Design system

## Direction

Parley should read as a calm technical review workspace: legible diagrams, restrained controls and explicit collaboration state. Use one light theme with cool neutral surfaces and a blue accent. Reserve colour emphasis for selection, actions and status. No gradients, decorative dashboards, stock imagery or dark-theme toggle are needed.

This document is the visual source of truth. The values below are implementation targets, not a claim that contrast or rendering has been visually verified.

## Tokens

Define raw values once in a frontend stylesheet, alias them to semantic tokens, and use semantic or component aliases in components. A single stylesheet is sufficient; no token build pipeline is needed.

| Semantic token                 | Value                 | Use                                                |
| ------------------------------ | --------------------- | -------------------------------------------------- |
| `--surface-app`                | `#F4F6F8`             | Page and canvas background                         |
| `--surface-panel`              | `#FFFFFF`             | Panels, dialogs and nodes                          |
| `--surface-muted`              | `#EEF2F6`             | Quiet hover and secondary areas                    |
| `--text-primary`               | `#172033`             | Headings, labels and body copy                     |
| `--text-secondary`             | `#526075`             | Metadata and helper text                           |
| `--border-subtle`              | `#D8DEE8`             | Panel dividers and passive borders                 |
| `--border-control`             | `#7A879A`             | Input boundaries and handles                       |
| `--accent`                     | `#2459C4`             | Primary action, links, focus and selected elements |
| `--accent-hover`               | `#1D48A0`             | Primary hover                                      |
| `--accent-active`              | `#173A80`             | Primary pressed                                    |
| `--accent-soft`                | `#EAF0FF`             | Selected row or toolbar background                 |
| `--success` / `--success-soft` | `#216647` / `#EAF6EF` | Saved and resolved                                 |
| `--warning` / `--warning-soft` | `#87530B` / `#FFF5DB` | Pending and reconnecting                           |
| `--danger` / `--danger-soft`   | `#B42332` / `#FFF0F1` | Failure and destructive actions                    |

For example, primitive blue `#2459C4` → `--accent` → `--button-primary-bg`. Do not repeat raw colour values inside components. Status always includes text or a distinct icon as well as colour. Participant colours may use blue, violet, teal and orange, but always pair them with names/initials; they do not communicate access rights.

## Typography, spacing and surfaces

- Use the system sans-serif stack; no external font request. Body 14px/20px, input text 14px/20px, helper text 12px/18px, section heading 18px/26px and page heading 28px/36px. Use 400/500/600 weights. Monospace is reserved for identifiers and technical values.
- Base spacing: 4, 8, 12, 16, 24, 32 and 48px. Panel padding 16px, dialog padding 24px, dashboard section gap 24px. Avoid compressed text to make controls fit.
- Default controls are 36px high; primary form actions 40px. Icon controls have at least a 32px square hit area and an accessible label. Tooltips supplement labels and must appear on keyboard focus too.
- Borders are 1px. Radius: controls 6px, panels/dialogs 10px, badges 999px. Most panels use borders without shadows. Floating menus/dialogs use `0 8px 24px rgb(23 32 51 / 12%)`; canvas nodes use a subtle `0 1px 3px rgb(23 32 51 / 8%)`.
- Keep controls and text aligned to a shared baseline. Restrict motion to short 120–160ms state transitions; disable nonessential transitions for reduced-motion preference.
- Inspector disclosure surfaces use the existing tokens without new raw values: a 320px right dock only while at least 560 CSS px of canvas remains after a 12px gap, or a full-width modal sheet on narrower widths. Both use one header (Inspector heading, visible Hide/Close, labeled native Panel select) and one internally scrolling body aligned to shared horizontal edges; inactive panels stay mounted and hidden. Panel controls are aligned to the same two inspector edges rather than separate cards, and long review text wraps inside the bounded body.

## Component variants and states

## Component variants and states

| Component      | Default and variants                                                                                                      | Interaction states                                                                                                                                               |
| -------------- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Button         | Primary blue/white for one main action; secondary white/border; ghost for quiet navigation; danger for confirmed deletion | Hover changes background, pressed darkens, disabled uses muted surface and text with explicit reason nearby; submitting retains label and adds spinner           |
| Input/textarea | Visible label above, control border, helper/error below                                                                   | Focus ring; invalid border plus textual message linked to field; pending submission retains content; password visibility control has a changing accessible label |
| Toolbar tool   | Icon and tooltip, selected tool has accent-soft background                                                                | `aria-pressed`, clear keyboard focus; disabled when no document or connection permits mutation                                                                   |
| Tabs           | Text labels with selected underline                                                                                       | Keyboard navigation and selected semantics; do not indicate selection solely by colour                                                                           |
| Dialog/menu    | Clear title, one primary action, cancel/close                                                                             | Focus enters dialog, stays within modal and returns to trigger; Escape closes unless submission would be ambiguously interrupted                                 |
| Status         | Icon plus plain text: Saved, Saving…, Not saved, Connecting…, Reconnecting…, Disconnected                                 | Announce meaningful transitions politely; never show Saved before server acknowledgement                                                                         |
| Toast/banner   | Toast for successful short actions; inline error or persistent banner for failures needing action                         | Error remains reachable until resolved/dismissed; no toast as the only form validation feedback                                                                  |

All keyboard focus uses a 2px accent outline with a 2px white separation from the control. Never remove visible focus. Destructive actions distinguish cancellation from confirmation. Do not make disabled controls the only explanation of missing access or prerequisites.

## Canvas and technical nodes

Canvas uses the app surface and a quiet 20px dot grid. Zoom and Fit controls sit in the bottom-left corner of the canvas. Canvas help and contextual Delete sit in an overlay along the lower edge. The document bar uses the existing panel, border and focus tokens. Its textual status and recovery actions wrap onto their own row at narrower widths. Edges use a 2px neutral stroke with clear arrowheads for directed connections; selected edges use a 3px accent stroke and a wider invisible hit area. Labels have a panel-coloured backing to remain legible over edges.

Technical nodes use a shared 176px default width, 72px minimum height, 12px padding, a 20px Lucide icon and a two-line label. Routers, switches, firewalls, clients, load balancers, servers, databases, API services, queues, workers and UML Components each have a distinct icon and visible type text. Node colour does not imply health or verification status. Generic rectangle/ellipse shapes and text use custom React Flow nodes; text nodes omit the technical header. Labels wrap, and long content is edited in the inspector rather than silently clipped without a way to read it.

Selected nodes have a 2px accent border; focused nodes also have the separated focus ring. Connection handles are visible on hover, selection and keyboard focus, with an enlarged hit area. Remote selection uses an outer participant marker and name, keeping the local selection visually distinct. Comment counts are accessible buttons that open the anchored thread list. Deleted anchors are represented in the comments panel, never as fabricated active canvas elements.

See [interaction specifications](interaction-specifications.md) for save/reconnect behaviour and [diagram document](../architecture/diagram-document.md) for persisted properties. Viewport, hover, focus, cursors and temporary drag state are not diagram styling data.
