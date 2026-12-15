The whiteboard comparison shows an important interaction pattern: FigJam and Miro deliberately separate ephemeral participation (cursor chat, reactions, following a presenter) from persistent feedback (comments and versions). Parley should preserve that speed, but add an explicit way to promote technical discussion into evidence, actions, and decisions.

Parley: competitor research and product strategy

Research snapshot: 15 December 2026.

Method: review of official documentation, product pages, repositories, and examples. No hands-on usability testing was performed.

Evidence standard

• Verified: explicitly documented in the linked primary sources.
• Not found: not present in the reviewed documentation; this does not prove the capability is absent everywhere.
• Proposed / hypothesis: my product-strategy interpretation, not an existing Parley decision or verified market need.
• Plan-dependent features are noted where relevant. Pricing and entitlements can change.

Executive assessment

Recommended product hypothesis: Parley should be a technical session workspace that turns diagrams, evidence, and discussion into a durable decision trail, rather than another general-purpose whiteboard.

Reasoning:

1. Canvas interaction is already well served. Excalidraw, tldraw, FigJam, and Miro provide strong references for sketching, structured objects, presence, presenter following, comments, and facilitation.
2. Technical depth already exists in several distinct forms. IcePanel and Structurizr provide architectural semantics and ADRs; Eraser provides broad technical diagramming, infrastructure ingestion, and AI.
3. The more defensible opportunity is the connective workflow: moving from what we observe → what we think → what we will test → what we decided → what changed, without losing the associated diagram and evidence.
4. I recommend troubleshooting as the initial lead use case, with architecture review supported through the same underlying records. IcePanel and Structurizr are already strong architecture-governance alternatives; a live troubleshooting session with a durable evidence and decision trail appears less directly served.

That positioning remains a hypothesis to validate, not a conclusion about market demand.

1. Competitor analysis matrix

1A. Drawing, collaboration, and communication

root = Stack([matrix])
matrix = Table(["Product", "Drawing and interaction patterns", "Collaboration", "Communication"], [
["Excalidraw", "Sketch-first infinite canvas: freehand, shapes, text, stickies, frames, libraries, and bound or elbow arrows. Keyboard-driven flowchart creation is a notable speed pattern.", "Hosted app supports real-time collaboration and end-to-end encryption. Excalidraw+ adds teams, access controls, presentations, voice hangouts, and screensharing. The editor SDK does not include a collaboration backend.", "Excalidraw+ supports element-, coordinate-, or scene-anchored threads with replies, mentions, reactions, resolution, and reopening. These are Plus capabilities, not core editor primitives."],
["tldraw", "General-purpose canvas with shapes, rich text, stickies, freehand, highlights, media, frames, groups, snapping, and arrows that remain bound to shapes.", "tldraw.com provides cloud files and guest sharing. tldraw office provides team files, roles, live cursors, and comments. The SDK separately offers sync, presence, selections, viewport state, and user following.", "Office and SDK commenting support point, area, and shape anchors, replies, mentions, reactions, and resolution. Cursor chat is deliberately short-lived and non-persistent."],
["React Flow", "Developer library for node-and-edge interfaces: typed nodes, handles or ports, edges, custom rich nodes, pan, zoom, and selection. It is not designed as a general whiteboard.", "No hosted collaboration product. Its multiplayer guide and collaborative example describe application-supplied synchronization, presence, persistence, and conflict handling.", "No first-party comment, mention, or review-thread system was found. Custom overlays are possible but are application-defined capabilities."],
["FigJam", "Marker, highlighter, washi tape, stickies, shapes, sections, and quick-create shapes with automatic connectors. Connectors snap to objects and follow them when moved.", "Multiplayer cursors, follow mode, spotlight, open sessions, and view/edit permissions. Spotlight gathers participants around a facilitator’s viewport.", "Persistent anchored comments, mentions, and resolution coexist with ephemeral cursor chat, emotes, stamps, high-fives, and paid-plan audio. Cursor chat explicitly has no retained log."],
["Miro", "Freehand and smart drawing, shapes, sticky notes, smart connection lines, frames, nested frames, layers, and one-click creation of connected objects.", "Real-time co-editing, cursors, follow, bring-to-me, and bring-everyone-to-me. Facilitators can guide attention without relying solely on screen sharing.", "Object-attached comments, mentions, resolution, notifications, reactions, chat, and paid-plan video calls with screen sharing. Comments are not included in board export."],
["IcePanel", "Visual but model-first: canvas objects and relationships are reusable model entities. Supports groups, tags, multiple C4 views, and guided Flows over an architecture.", "Official sources claim real-time simultaneous editing. Detailed cursor presence and same-object conflict behavior were not found in the reviewed docs.", "Comments are typed as Question, Inaccuracy, or Idea, with replies, mentions, notifications, and resolution. These types also feed architecture health-check workflows."],
["Structurizr", "Model-as-code is canonical. The browser diagram editor adjusts layout, alignment, and relationship routing rather than providing drag-and-drop model authoring.", "Server roles and sharing are documented, but the recommended collaboration workflow is Git and pull requests. No live collaborative canvas was found.", "No native user-facing diagram comments or mention workflow was found. Documentation, ADRs, Git discussions, and pull requests carry communication."],
["Eraser", "Direct-manipulation freeform canvas plus diagram-as-code. Supports groups, connectors, icons, styling, AI-assisted edits, and conversion from code to a freeform copy.", "Real-time collaboration is documented, including simultaneous editing for Maps. Sharing supports team members, guests, view links, and editable links. Detailed ordinary-canvas presence behavior is less explicit.", "Canvas comments can be free-standing or attached to elements; document comments attach to text. Threads can be resolved or hidden. The mentions documentation labels Canvas mentions as coming soon."]
])

1B. Technical diagramming, revision, and decisions

root = Stack([matrix])
matrix = Table(["Product", "Technical diagramming", "Revision workflow", "Decision-making support"], [
["Excalidraw", "Libraries and Mermaid conversion support technical explanation. Supported Mermaid flowchart, sequence, class, ER, and state diagrams become editable elements; other types can fall back to images. No reusable architecture model.", "No shipped public revision timeline was found. A maintainer stated in September 2026 that revision history was not planned for the free app and that Excalidraw+ versioning was not publicly exposed.", "No native voting, approval, or durable decision-record workflow was found. Voting can be improvised with canvas objects."],
["tldraw", "Generic technical canvas. The workflow starter kit demonstrates custom nodes, ports, connections, dependency ordering, and execution, but these are developer capabilities rather than end-user technical semantics.", "SDK history provides local undo and redo and explicitly ignores remote changes. Long-term shared snapshots are an application responsibility. Timeline examples are developer examples, not a persistent product history.", "No first-class voting, approval, or decision log was found. Decision-like nodes and statuses must be application-defined."],
["React Flow", "Strong semantic-graph primitives: typed nodes, multiple handles, custom content, edges, and subflows. Automatic layout requires external layout libraries or application logic.", "Save-and-restore and undo/redo examples demonstrate state persistence patterns. No native shared version timeline was found.", "No native organizational decision workflow. Approval or voting behavior can be represented through custom application nodes, but is not supplied as a product feature."],
["FigJam", "Flowchart and advanced technical shapes, AWS, Azure, GCP, and Kubernetes libraries, code blocks, AI generation, and Mermaid paste into editable diagrams. C4 templates exist, but that does not make the board a consistent C4 model.", "Automatic and named versions can be viewed, described, restored, duplicated, and shared by link. Starter retention is 30 days; paid plans document unlimited history.", "Hidden voting with saved tallies, timers, stamps, and meeting facilitation. Voting records preferences; no native ADR, decision owner, rationale, or approval lifecycle was found."],
["Miro", "Broad plan-dependent packs including UML, ERD, AWS, Azure, Cisco, Kubernetes, and data flow. Mermaid offers code-linked editing for supported cases; draw.io integration adds further formats. AWS Cloud View imports account inventory.", "Paid-plan versions are backed up hourly after changes and at session end, retained for 90 days, and restored as separate boards. Activity tracks edits but not object movement and compresses repeated edits.", "Anonymous voting with saved results, polls, private mode, timers, and estimation. Estimation lets a facilitator choose the final estimate. No native ADR lifecycle was found."],
["IcePanel", "C4 context, app/container, and component levels with shared model identities, relationships, tags, technology icons, and Flow overlays. JSON/YAML import and APIs exist, but import is not a full export-edit-reimport round trip.", "Named immutable landscape versions, object history, and future-state Drafts. Drafts summarize changes, require conflict resolution, and create a new version when merged.", "Native ADR-style records with status, content, and links to URLs, diagrams, drafts, and other decisions. No voting or reviewer-quorum workflow was found."],
["Structurizr", "Strong C4, dynamic, deployment, infrastructure, custom, and filtered views through DSL. Cloud and Kubernetes themes and modeling patterns are documented; these do not constitute live cloud discovery.", "Git supplies source diffs and pull-request review. Server versions can be viewed and reverted. Server branches lack built-in branch diff, merge, and rebase; the merge command concerns layout.", "Imports and renders ADRs with IDs, dates, statuses, and content, and links diagram elements to decisions. Review and approval remain external processes such as pull requests."],
["Eraser", "Cloud architecture, flowchart, ERD, sequence, BPMN, extensive cloud/network/Kubernetes icons, and broad AI generation. Read-only source connectors build scan-based infrastructure models rather than continuously live topology.", "File versions can be previewed, restored, or duplicated. GitHub sync supports branches, commits, and PRs, with important pull and conflict limitations. No native visual side-by-side diff was found.", "No native ADR register, voting, reviewer assignment, or approval workflow was found. GitHub PRs can provide an external review process."]
])

Primary documentation and examples

Excalidraw

• Official repository and editor feature list
• Excalidraw+ for Teams
• Mermaid-supported diagrams
• Element and scene comment anchoring
• Revision-history status and maintainer response

tldraw

• Default shapes and canvas interactions
• SDK collaboration features
• tldraw sync and application responsibilities
• Office collaboration and comments
• SDK commenting
• Local history semantics
• Workflow starter-kit example

React Flow

• Core node, edge, and handle concepts
• Why React Flow is not designed for whiteboards
• Multiplayer architecture guide
• Collaborative editor example
• Custom nodes
• Subflows
• Save-and-restore example

FigJam

• FigJam guide
• Shapes and technical libraries
• Connectors and Mermaid-based diagrams
• Anchored comments
• Spotlight and following
• Voting sessions
• Version history
• Accessibility guidance, including cursor-chat limitations
• Network-diagram example
• C4 template example

Miro

• Mapping and diagramming
• Comments and their export limitations
• Attention management
• Board versions
• Activity history and limitations
• Voting
• Mermaid diagrams, editing, and limitations
• Current video-call documentation
• Network-diagram examples
• C4 community template

IcePanel

• Diagramming
• Shared model behavior
• Flows
• Typed comments
• Versions
• Drafts and merging
• Decision records
• Model-import limitations
• Networking-diagram template

Structurizr

• Architecture as code
• Diagram editor scope
• Recommended Git-based server workflow
• Workspace versions
• Branch limitations
• ADR support
• Dynamic-view example
• Deployment-view example

Eraser

• Freeform diagrams
• Diagram as code
• Architecture-diagram examples
• Comments
• Version history
• Data-source connectors
• Cloud diagrams and scan-based freshness
• AI diagramming
• Git Sync and limitations

2. Proposed feature inventory for Parley

This is a possibility inventory, not a commitment to build everything.

root = Stack([inventory])
inventory = Table(["Functional area", "Candidate capabilities", "Reasoning"], [
["Workspace and canvas", "Persistent shared workspace; infinite canvas; shapes, text, stickies, freehand; bound connectors; grouping, frames, layers; undo/redo; reusable selection and navigation patterns.", "These are baseline interaction expectations established by Excalidraw, tldraw, FigJam, and Miro. Without them, technical structure would feel restrictive rather than helpful."],
["Technical objects and views", "Stable node and edge identities; optional types such as service, database, network device, zone, and external actor; ports; metadata; status; tags; reusable components; filtered views.", "Lightweight semantics enable evidence attachment, useful history, and decisions about specific system elements without forcing every sketch into C4."],
["Evidence and troubleshooting", "Evidence cards for logs, screenshots, metrics, traces, tickets, and URLs; source and captured-at timestamps; freshness; affected-path highlighting; observations, hypotheses, tests, and ruled-out causes.", "This connects the artifacts responders already use to the topology being discussed and reduces the risk of treating old or unverified information as current fact."],
["Live collaboration", "Presence, cursors, selections, simultaneous editing, attributed changes, follow presenter, break away, rejoin, and basic view/comment/edit roles.", "A shared viewport supports explanation, while independent navigation supports parallel investigation. Both are necessary for technical sessions."],
["Communication", "Element- and region-anchored threads; replies, mentions, notifications, resolution; persistent session notes; optional ephemeral cursor chat and reactions.", "Persistent threads support asynchronous review. Ephemeral communication supports live participation but should not become the only record of important technical content."],
["Review and facilitation", "Agenda, presenter path, review checklist, private brainstorming, optional voting, timers, and structured alternatives.", "Architecture reviews need guided comparison, not just simultaneous editing. Voting can reveal preferences but should remain an input rather than the decision itself."],
["Decisions and actions", "Decision records with owner, status, rationale, alternatives, consequences, dissent, and supersession; action items with owner and state; links to elements, evidence, threads, and snapshots.", "This is the main opportunity to go beyond resolved comments and vote tallies. It preserves why an outcome was reached and what happened next."],
["Revision and audit", "Named checkpoints, automatic versions, activity timeline, preview and restore, human-readable change summaries, baseline versus working state, and later semantic or visual diffs.", "Technical users need to reconstruct both the artifact and the reasoning. A snapshot alone does not explain why a relationship, hypothesis, or decision changed."],
["Organization and templates", "Workspaces, search, tags, reusable stencils, incident and architecture-review templates, and links to related sessions or systems.", "Templates reduce blank-canvas time and encourage consistent capture without prescribing the investigation or review outcome."],
["Interoperability and reporting", "Image/PDF export; read-only links; portable decision and timeline reports; later Mermaid, Structurizr, IcePanel, draw.io, Git, and ticket integrations.", "Parley’s output must remain useful in incident reviews, ADR repositories, documentation, and engineering workflows rather than becoming trapped on a canvas."],
["Accessibility and inclusion", "Keyboard operation, nonvisual outline of objects and threads, text alternatives for spatial information, cursor visibility controls, reduced motion, and asynchronous participation.", "FigJam explicitly documents that ephemeral cursor chat is inaccessible to screen readers and easy to miss. Important technical communication therefore needs a persistent equivalent."],
["Security and administration", "Scoped guests, workspace permissions, retention controls, audit access, SSO and enterprise administration as later requirements.", "Troubleshooting evidence can expose sensitive infrastructure and customer data. Access and retention are product requirements, not merely operational details."],
["AI and extensibility", "Optional diagram generation, session summaries, suggested hypotheses, consistency checks, APIs, and automation—with source citations and human confirmation.", "Eraser demonstrates the appeal of AI, but Parley’s trust model would require observed facts, source-backed inference, AI hypotheses, and human conclusions to remain distinguishable."]
])

3. Detailed end-to-end workflows

These are proposed Parley workflows, not descriptions of existing functionality.

3A. Network troubleshooting

Scenario: a team investigates intermittent checkout timeouts following a network configuration change.

root = Stack([flow])
flow = Steps([
{title: "1. Open and scope the incident", markdown: "The incident lead creates a workspace from a network-troubleshooting template, records customer impact, start time, severity, and current responders, and invites view, comment, and edit participants. **Why:** a shared scope prevents the canvas from becoming an unstructured collection of observations."},
{title: "2. Establish the topology and confidence level", markdown: "Responders import or sketch Client → CDN → load balancer → checkout service → database. They mark nodes and connections as verified, assumed, or unknown and identify the affected region or availability zone. **Why:** responders need to distinguish the system they believe exists from the paths actually verified during the incident."},
{title: "3. Attach evidence to the relevant path", markdown: "Participants pin sanitized log excerpts, metric screenshots, trace links, and change-ticket URLs to nodes or connections. Each item includes source and captured-at time; older evidence is visibly stale rather than silently treated as live. **Why:** this reduces context switching and prevents evidence from becoming detached from the component it concerns."},
{title: "4. Investigate observations and hypotheses in parallel", markdown: "The lead highlights the affected path. Responders create separate Observation, Hypothesis, and Test cards—for example, an observed timeout increase, a hypothesis about an incorrect return route, and a proposed connectivity test. Participants can follow the lead or break away to inspect another branch. **Why:** typed records reduce confusion between facts and theories while independent navigation supports parallel work."},
{title: "5. Choose the next diagnostic action", markdown: "The team links a hypothesis to an action with an owner, expected observation, and safety or rollback note. A vote may help surface preferences, but the incident lead explicitly records the chosen action and reason. **Why:** a poll alone does not establish authority, accountability, or rationale."},
{title: "6. Checkpoint the working state and validate the result", markdown: "Before an externally executed firewall rollback, the team creates a named checkpoint and links the proposed change. Afterward, it records the actual change, new evidence, and whether the hypothesis was confirmed, rejected, or left unresolved. Parley does not execute the infrastructure change. **Why:** the checkpoint makes before-and-after reasoning reconstructable without implying that the workspace is an operations console."},
{title: "7. Resolve and hand off", markdown: "The lead records the confirmed or most probable cause, contributing factors, ruled-out hypotheses, remaining actions, and owners. Parley preserves the initial, intermediate, and final snapshots and exports a timeline and decision summary. If the incident exposed inaccurate architecture, a follow-up update is linked rather than silently rewriting the baseline. **Why:** the incident becomes reusable organizational knowledge, not just a discarded meeting board."}
], "column")

3B. Software architecture review

Scenario: a team reviews whether to move order processing from a monolith to an asynchronous worker and queue.

root = Stack([flow])
flow = Steps([
{title: "1. Prepare the review and its decision scope", markdown: "The author creates a review from a template, states the question, constraints, non-goals, and required participants, and prepares context, container, and relevant sequence views. **Why:** participants should know whether they are evaluating a specific proposal, exploring alternatives, or approving an implementation direction."},
{title: "2. Collect asynchronous pre-read feedback", markdown: "Reviewers add element-anchored Questions, Risks, Inaccuracies, and Suggestions before the meeting. The author resolves factual errors and groups unresolved concerns into the agenda. **Why:** meeting time can focus on uncertainty and trade-offs instead of basic explanation and typo correction."},
{title: "3. Conduct a guided system walkthrough", markdown: "The presenter leads participants through order submission, persistence, payment, and fulfillment. Participants can temporarily leave follow mode to inspect an interface and then rejoin. **Why:** guided attention and independent inspection serve different comprehension needs."},
{title: "4. Develop alternatives without damaging the baseline", markdown: "The team keeps the current architecture intact and creates working alternatives: synchronous extraction, asynchronous queue, and a retained-monolith option. Each alternative can reuse stable system identities while changing relevant relationships and metadata. **Why:** comparison should not require destructive edits or three disconnected drawings with inconsistent names."},
{title: "5. Evaluate trade-offs and uncertainties", markdown: "Participants compare reliability, latency, operational complexity, cost, delivery risk, and reversibility. Claims link to benchmarks, operational evidence, or explicit assumptions. Optional voting reveals preference or confidence, but unresolved risks remain visible. **Why:** a majority preference does not remove technical uncertainty or replace accountable judgment."},
{title: "6. Record the decision and its consequences", markdown: "The decision owner creates a record containing the chosen option, rejected alternatives, rationale, consequences, dissent, review date, and status, linked to the affected elements and evidence. Concerns become accepted risks or owned actions rather than disappearing when comments are resolved. **Why:** this preserves organizational reasoning and makes later reconsideration legitimate and traceable."},
{title: "7. Publish the accepted baseline and follow through", markdown: "The team names an accepted-review snapshot, assigns actions, and exports or links the decision into its ADR or documentation system. A later revision can supersede the decision while retaining the original context. **Why:** the review ends with an accessible outcome and execution path rather than a board whose meaning depends on having attended the meeting."}
], "column")

4. Usability problems and opportunities

These are opportunity hypotheses derived from documented product boundaries, not findings from Parley usability research. They should be tested with target users.

root = Stack([opportunities])
opportunities = Table(["Observed pattern", "Parley opportunity", "Reasoning and validation needed"], [
["General whiteboards make technical objects easy to draw but mostly leave their meaning informal.", "Use progressive semantics: allow generic shapes initially, then optionally classify important objects and connections.", "This could preserve sketching speed while enabling evidence links and meaningful history. Test whether users perceive the metadata as useful or as administrative overhead."],
["Model-first tools provide consistency but impose a more prescribed authoring model.", "Separate the freeform working view from the stable identity of important technical entities.", "This may combine Excalidraw-like exploration with IcePanel-like continuity. Validate that users understand when a sketch becomes a maintained system object."],
["Cursor chat and reactions are fast but ephemeral; FigJam documents accessibility limitations.", "Offer ephemeral participation with a one-step way to promote content into a persistent note, thread, evidence item, or decision.", "Important technical content should not depend on reading a temporary message in time. Test whether promotion creates too much duplicate content."],
["Many products allow a comment to be resolved, but resolution does not necessarily explain the outcome.", "Require or encourage an outcome when closing substantive threads: change made, decision recorded, action assigned, accepted risk, or no change needed.", "This could close the gap between discussion and accountability. Avoid adding ceremony to trivial comments."],
["FigJam and Miro support voting; IcePanel and Structurizr support ADRs.", "Treat votes as input to a decision, then capture decision owner, rationale, alternatives, and consequences separately.", "This connects preference gathering to durable reasoning without assuming that voting equals agreement or authority."],
["Version history commonly restores snapshots; semantic explanation is thinner. Structurizr branches lack built-in model diff/merge, and Eraser documents no native visual diff.", "Provide named checkpoints and human-readable change summaries first; add semantic and visual comparison after validating the need.", "Users need to know what changed and why, not merely recover an old board. Full diffing may be expensive and should not block initial validation."],
["Eraser infrastructure models reflect the latest scan; general canvases rely on manually supplied technical content.", "Show source, captured-at time, and freshness on evidence and imported topology.", "Responders can otherwise mistake stale state for live truth. Test which freshness indicators people actually understand during urgent work."],
["IcePanel Drafts explicitly separate future-state work from the current model.", "Use a baseline-versus-working-state model for incidents and reviews, with explicit promotion of accepted changes.", "Troubleshooting annotations and speculative designs should not silently rewrite trusted architecture. Validate that this distinction remains comprehensible to occasional users."],
["Follow and spotlight support presentation; independent canvas navigation supports exploration.", "Make follow, break away, and rejoin explicit and low-friction, with a visible indication of whose view is being followed.", "Technical sessions repeatedly switch between explanation and parallel investigation. Test for accidental disorientation and unwanted viewport changes."],
["Large boards use frames, layers, filters, and comments to manage complexity.", "Provide task-focused views such as Topology, Evidence, Decisions, and Timeline over the same workspace.", "Alternative representations may be easier to scan and more accessible than zooming around a dense canvas. Validate that users understand these are views of shared records, not separate copies."],
["Miro comments are not exported; ephemeral communication in several products is intentionally not retained.", "Create a portable session report containing context, evidence references, decisions, actions, and unresolved questions.", "The value of Parley should survive outside the live workspace. Test whether exported reports are sufficient for nonparticipants to reconstruct the session."]
])

5. Proposed MVP scope

Recommended MVP promise

During a live technical session, a team can map the system, attach evidence, agree on next steps, and leave a record that a nonparticipant can reconstruct.

This promise tests Parley’s potential differentiation rather than competing primarily on drawing polish, icon count, or AI generation.

Essential

root = Stack([mvp])
mvp = Table(["Essential capability", "Included scope", "Why it belongs in the MVP"], [
["Persistent session workspace", "Autosaved workspace with a shareable link, session metadata, and one network-troubleshooting and one architecture-review template.", "Validates the complete session lifecycle rather than an isolated drawing demo."],
["Core visual editing", "Shapes, text, freehand annotation, bound connectors, grouping, frames, pan/zoom, and undo/redo.", "Provides the minimum expressive freedom needed for real technical explanation. Advanced whiteboard breadth is not necessary for the first test."],
["Lightweight technical semantics", "Stable node and edge identities; a small set of optional types; metadata and verification or health status; generic objects remain available.", "Stable identities are what make evidence, decisions, and meaningful history possible. A full C4 metamodel is not required to test that value."],
["Live collaboration and access", "Presence, cursors, simultaneous editing, follow/break-away/rejoin, and view/comment/edit roles.", "Real-time troubleshooting is part of the stated product premise. Following supports explanation while break-away supports investigation."],
["Persistent contextual discussion", "Element- and region-anchored threads, replies, mentions, resolution, and a session-notes area.", "Needed for both live handoff and asynchronous architecture review. Native chat, audio, and video are not required to validate this."],
["Evidence and reasoning records", "Manually created evidence, observation, hypothesis, test, action, and decision cards linked to canvas objects; owner, status, source, and timestamps where relevant.", "This is the core differentiated workflow. Manual evidence is sufficient to test whether connecting reasoning to the diagram matters before building integrations."],
["Baseline, checkpoints, and history", "Baseline versus working state, named checkpoints, basic attributed activity, version preview, and restore.", "Allows speculative work without damaging the original and tests whether users value reconstructing a session."],
["Handoff and export", "Read-only sharing plus a readable session summary with decisions, actions, evidence links, and timeline; image or PDF export for diagrams.", "The result must be useful to nonparticipants and outside Parley. This is also the clearest way to evaluate the MVP promise."],
["Baseline accessibility", "Keyboard access to core actions, a noncanvas list of records and comments, visible focus and status text, and controls for distracting presence.", "Accessibility should constrain the interaction model from the start rather than be retrofitted after spatial-only workflows become entrenched."]
])

Optional enhancements—not required to validate the core hypothesis

root = Stack([optional])
optional = Table(["Enhancement", "Why it should remain optional initially"], [
["Full C4 model with reusable multi-view consistency", "Valuable for architecture-centric customers, but it substantially increases conceptual and workflow scope. IcePanel and Structurizr already serve this need well; adopt it only if architecture governance becomes the selected wedge."],
["Live cloud, network, observability, and ticketing connectors", "Integrations can reduce manual capture but introduce source-specific freshness, permissions, and data-handling questions. Manual evidence first tests whether the connected workflow is valuable."],
["Bidirectional Mermaid, Structurizr, or other diagram-as-code synchronization", "Interoperability matters, but round-trip ownership and conflict semantics are substantial product decisions. Simple import or export can come earlier if target users require it."],
["Advanced semantic and visual diffs", "Useful once stable identities and decisions prove valuable. Named checkpoints and readable activity are enough to test the initial revision need."],
["Native audio, video, voting, timers, and private brainstorming", "These improve facilitation but do not validate Parley’s unique technical record. Existing meeting tools can support early pilots; voting should not be mistaken for decision capture."],
["AI generation, summaries, hypotheses, and verification", "Potentially powerful, but it should follow evidence and provenance requirements. Otherwise AI may make the workspace look capable while weakening trust in technical conclusions."],
["Formal approvals, reviewer quorum, and full branch/merge governance", "Important for regulated or architecture-governance use cases, but unnecessarily heavy for lightweight incident and design sessions. Add after the required decision authority is known."],
["Enterprise SSO, SCIM, custom retention, audit exports, self-hosting, and data residency", "These may be essential for a chosen customer segment, but that segment must be identified first. Basic workspace permissions remain necessary in the MVP."],
["Large icon catalog, plugin platform, public API, offline mode, and full mobile editing", "Each expands breadth without answering whether evidence-to-decision collaboration is the reason customers choose Parley."]
])

Suggested MVP validation criterion

Ask a person who did not attend a pilot session to reconstruct:

1. What system or incident was being discussed?
2. What was observed versus assumed?
3. What options or tests were considered?
4. What was decided or changed, by whom, and why?
5. What remains unresolved?

Reasoning: this tests durable shared understanding—the proposed differentiator—more directly than measuring objects drawn, cursor activity, or time spent on the canvas.

6. Unanswered product questions and assumptions

Highest-priority questions

root = Stack([questions])
questions = Table(["Question for you", "Provisional assumption used above", "Why your answer matters"], [
["1. What is the initial beachhead: live troubleshooting, architecture review, or equal investment in both?", "Troubleshooting leads; architecture review reuses the same records.", "This determines templates, technical depth, facilitation, integrations, and which competitors matter most."],
["2. Is the primary artifact a time-bounded session or a continuously maintained system of record?", "A persistent session with reusable artifacts; not necessarily the canonical architecture repository.", "This determines whether Parley optimizes for incident history and handoff or long-term model maintenance and governance."],
["3. How much technical semantics do users actually want?", "Freeform drawing with optional lightweight types and stable identities.", "Full C4 or network semantics could improve consistency but also exclude rapid exploratory work and less technical participants."],
["4. Must Parley show live operational truth, or is manually attached evidence sufficient initially?", "Manual evidence with source and freshness; no live connectors in the MVP.", "Live data changes the product’s trust, permission, freshness, and integration requirements substantially."],
["5. Who has decision authority in the target workflow?", "A facilitator or designated owner records the outcome; voting is advisory.", "This determines whether Parley needs simple decision capture, formal approval, reviewer quorum, or organizational audit controls."],
["6. What kinds of sensitive evidence will users paste or connect?", "Users may attach sensitive logs and diagrams, but secrets and regulated data are not intentionally required for initial pilots.", "The answer affects sharing, guest access, retention, redaction, enterprise controls, and whether cloud deployment is acceptable."],
["7. Is Parley expected to replace any existing communication or documentation tool?", "It complements existing meetings, chat, incident management, and ADR/documentation systems.", "Trying to replace several tools would greatly expand MVP scope and change interoperability requirements."],
["8. What must remain the source of truth after a session?", "Parley stores the session record, while operational systems and architecture repositories remain authoritative unless explicitly updated.", "This determines export, synchronization, conflict handling, and whether users will trust Parley with maintained architecture."]
])

Additional questions

1. Who is the primary user and who is the buyer?

   SRE/incident responder, network engineer, software architect, engineering manager, consultant, or another role? Their frequency of use and purchasing authority differ significantly.

2. What is the expected collaboration size?

   My provisional assumption is roughly 3–15 active participants, with additional viewers. Larger incident bridges or review audiences would require stronger moderation, presence management, and notification controls.

3. Are external guests fundamental to the initial use case?

   Consultants and vendors may need time-limited, scoped access; internal-only teams may not.

4. Which technical domains must the first templates cover?

   Physical networks, cloud networking, Kubernetes, distributed applications, security incidents, and database troubleshooting need different object types and evidence.

5. Which imports and exports are adoption blockers?

   Candidates include Visio/draw.io, Mermaid, Structurizr, cloud inventory, existing architecture diagrams, Markdown ADRs, and incident tickets. This should be based on target users’ current artifacts rather than format breadth.

6. How long must sessions and evidence remain available?

   Incident retention, customer confidentiality, and ADR permanence may imply conflicting lifecycle requirements.

7. Is desktop-only participation acceptable for early pilots?

   The workflows above assume a desktop browser for active editing, with viewing and commenting potentially available elsewhere.

8. What role, if any, should AI play in the initial product promise?

   My recommendation is not to make AI the MVP differentiator. If included, determine whether it may read customer evidence and whether every generated claim must cite a source.

9. What commercial model are you considering?

   Per-editor pricing, workspace pricing, incident-based usage, or consultant-oriented sharing would change collaboration and guest-access priorities.

10. What outcome would make you continue after the MVP?

    Possible measures include faster incident alignment, fewer repeated explanations, better review participation, more complete decision records, or reuse of past sessions. Choosing one primary outcome prevents feature-count-based evaluation.

Assumptions explicitly requiring confirmation

• Parley is a browser-accessible, persistent shared workspace.
• Both synchronous and asynchronous participation matter.
• Users already have chat, meeting, monitoring, ticketing, and documentation tools.
• Parley should record proposed and executed changes, not execute infrastructure remediation itself in the MVP.
• Initial evidence can be added manually without live integrations.
• Architecture review is a secondary validation workflow, not a commitment to full C4 support.
• Early pilots do not require formal regulatory compliance or self-hosting.
• The central value hypothesis is continuity from discussion to evidence, decision, and history, not superior drawing alone.

The most consequential answers are Questions 1–4. Together they determine whether Parley is primarily an incident workspace, an architecture system of record, or a broader platform—and therefore what the MVP should deliberately exclude.
