# Information architecture

Routes below are intended UI routes for later sessions, not currently implemented endpoints. The browser must reach the API through the same origin; see [system overview](../architecture/system-overview.md).

| Screen       | Intended route                                 | Entry and exit                                                                       |
| ------------ | ---------------------------------------------- | ------------------------------------------------------------------------------------ |
| Login        | `/login`                                       | Registration link; successful login opens requested authorised location or dashboard |
| Registration | `/register`                                    | Login link; successful registration follows the agreed authentication contract       |
| Dashboard    | `/workspaces`                                  | Workspace list, creation and selected workspace diagrams                             |
| Workspace    | `/workspaces/:workspaceId`                     | Diagram list and owner-only member addition                                          |
| Diagram      | `/workspaces/:workspaceId/diagrams/:diagramId` | Canvas, review panels and revisions; breadcrumb returns to workspace                 |

A copied diagram URL never grants membership. Authentication expiry leads to login with a safe internal return location; an authenticated nonmember sees an access-denied state with a dashboard link. Historical snapshots open inside a clearly labelled read-only revision view rather than replacing the editable document.

## Authentication

```text
+------------------------------------------------------------------+
| Parley                                                           |
|                                                                  |
|                    Welcome back                                  |
|                    Continue your technical review                |
|                    Email                 [                    ]  |
|                    Password              [              Show  ]  |
|                    [ Log in                                   ]  |
|                    New to Parley? Create an account               |
|                                                                  |
+------------------------------------------------------------------+
```

Keep the form to a centred 400px column. Registration adds name and password guidance. Use explicit labels, inline validation and a form-level server failure message. No social login, password reset or decorative product-preview controls are planned for the prototype.

## Dashboard

```text
+------------------------------------------------------------------+
| Parley                                      Account name  Log out |
+---------------------+--------------------------------------------+
| Workspaces          | Network review                             |
| > Network review    | 3 diagrams          Members   + New diagram |
|   Architecture      |                                            |
|                     | Diagram                 Updated             |
| + New workspace     | Checkout topology       Today        Open   |
|                     | Proposed architecture   Yesterday    Open   |
+---------------------+--------------------------------------------+
```

Use a 224px navigation rail and a content column with 32px padding. Prefer diagram rows over decorative previews until trustworthy previews exist. The selected workspace name is the page heading. Creation dialogs request only required names; they do not offer unavailable templates. Empty workspaces show a short explanation and a New diagram action. No-workspace state offers Create workspace and explains that an owner can add an existing account.

### S2B application shell and workspace dashboard

S2B implements the shell and workspace index. `/workspaces` presents the complete server-ordered workspace register in the main region and compact workspace shortcuts in the rail. Flat divided rows show the actual name, `Owned by you` or `Shared with you`, the real update date and an Open link. There are no workspace cards, counts, previews, marketing areas or unsupported activity labels. At narrow widths the rail moves above the main region instead of using a menu with hidden navigation.

The creation action opens a native modal dialog with one workspace-name field. Successful creation updates both register and shortcuts, then opens `/workspaces/:workspaceId`. S2B's initial temporary destination has been replaced by the S2C workspace interior below. Loading, request failure and unavailable-resource states remain inside the authenticated shell.

### S2C workspace interior and diagram record

The workspace interior at `/workspaces/:workspaceId` keeps the real workspace name, access role, update date and Back to workspaces link. Below that, flat divided rows replace any card layout:

- **Diagrams** comes first as the primary work surface. Both owners and members see the real server-ordered diagram list (name link, one-line UTC update date, Open link) or a first-diagram empty state, and a `New diagram` primary action opens a native creation dialog. Creation opens the newly created diagram, and returning to the workspace fetches the list again without a hard reload.
- **Members** comes second. Every member sees the real member list (display name with a self marker, email, plain `Owner`/`Member` role, one-line UTC join date). Only the owner sees the secondary `Add member` action; it opens a native dialog that adds an existing registered email, states that no invitation email is sent, and surfaces server validation/duplicate/unknown-account messages inline. Members see no add control or invitation affordance.

Each section owns its loading, empty, error and retry states independently. Copy uses `No diagrams yet`/first-diagram guidance for the empty diagram state; 404 responses show non-disclosing workspace/diagram unavailable messaging, and 401 responses use the shared session-expiry redirect. No fake counts, avatars, previews, invitations, public links, member removal or role editing are shown.

The diagram route `/workspaces/:workspaceId/diagrams/:diagramId` is currently a minimal read-only destination: Back to the real workspace name, real diagram heading, workspace link, UTC update date, real element count and an explicit note that editing/canvas controls arrive in a later release. It intentionally shows no canvas, toolbar or preview. A copied diagram URL never grants access; an outsider or a diagram paired with the wrong workspace sees the same non-disclosing unavailable state.

## Diagram workspace

```text
+--------------------------------------------------------------------------+
| Parley / Network review / Checkout topology   Saved   [AB][CD]   Share     |
+-----------+--------------------------------------------+-----------------+
| Select    |                                            | Properties      |
| Connect   |                                            | Comments        |
| Components|        [Router] ------> [Firewall]          | History         |
| Shapes    |                                            | Decisions       |
| Text      |                        [API service]       |-----------------|
|           |                            |               | Selected node   |
|           |                        [Database]          | Label [       ] |
|           |                                            | Type  Database  |
|           |                                            |                 |
+-----------+--------------------------------------------+-----------------+
| − 100% +   Fit view                 Revisions               Connected     |
+--------------------------------------------------------------------------+
```

Top bar 56px, left toolbar 72px with labelled flyouts, right inspector 320px and bottom status bar 32px. Canvas occupies the remaining area without page scrolling. Target desktop viewport is 1280×800 or larger; at 1024px the inspector becomes a dismissible overlay so the canvas retains usable width. Authentication and dashboard should reflow at smaller widths; full mobile editing is outside scope. A narrow-editor notice must explain the desktop preference without blocking navigation back to the dashboard.

The inspector has Properties, Comments and History tabs (Decisions follows in S10). Selecting an element updates Properties and the comment anchor. Comments can switch between selected-element threads and all diagram threads, including deleted anchors. History lists saved revision metadata in server order, captures named revisions and starts read-only previews and Before → After comparisons. Decisions are diagram-level records with an optional revision link, independent of canvas selection. With nothing selected, Properties shows the diagram name and selection instructions.

Revision access opens a History panel listing name, creator, time and source document version with loading, empty, error and Retry states. Opening one shows a read-only preview overlay over the still-mounted live canvas with a prominent revision name, saved metadata, pan/zoom only and Close preview/Escape dismissal; opening or closing it never replaces the live graph or discards inspector drafts. Comparing two distinct revisions shows Before → After labels, counts and Added, Removed and Changed lists using stable IDs, readable labels and changed-field before → after values; ordering-only and version-only differences are ignored. No restore, branch, side-by-side, animated overlay or export control appears.

Navigation, properties and persistence follow the [interaction specifications](interaction-specifications.md), [API contracts](../architecture/api-contracts.md) and [revision decision](../decisions/revision-history.md).
