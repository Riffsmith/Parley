Handover: Parley — Four-Day Prototype Development

You are continuing work on Parley, a real-time collaborative technical design and troubleshooting workspace.

Your first responsibility is to understand the project, its deadline, existing research, intended scope, and development preferences. Do not immediately start writing code or suggest a generic development plan.

I want you to help me prepare an AI-assisted, documentation-first, subagentic software development workflow.

Your deliverable in this conversation must be:

1. A Project Setup Prompt for the first AI coding session.
2. A Project Coding Prompt for subsequent implementation sessions.
3. Clear instructions on how I should use these prompts with my AI coding harness, including which instructions and documents to provide, how to delegate to subagents, how to review results, and how to maximize the quality of implementation and UI.

Do not implement the application in this conversation.

---

1. Project background

Project name

Parley: A Real-Time Collaborative Technical Design and Troubleshooting Workspace.

Original abstract

Technical problem-solving frequently involves multiple people examining a shared diagram, identifying issues, proposing changes, and agreeing on a solution. In computer networking, participants may need to investigate connectivity problems using a network topology. In system design, developers may need to evaluate architectural alternatives, discuss component dependencies, and review proposed changes. Although existing diagramming and communication tools support drawing and discussion, these activities may be spread across separate workspaces, making it difficult to associate feedback with specific diagram elements and preserve the reasoning behind design decisions.

Parley is a web-based collaborative workspace designed to support the creation, review, and discussion of technical diagrams in real time. The application uses WebSockets to synchronize diagram changes and participant activity across connected users. It provides a common diagram editor with nodes, connectors, labels, and shapes, along with contextual comments, revision comparison, and decision notes. Participants can collaboratively develop a network topology or software architecture, discuss proposed changes, resolve feedback, and save the resulting design with its associated explanations.

The proposed system aims to reduce the friction involved in remote technical collaboration by bringing diagram editing, structured feedback, and design review into a single workspace. Its initial scope focuses on networking and system architecture scenarios, while its generic diagram model allows the same collaboration engine to support other technical design tasks. The project will evaluate synchronization correctness, consistency of saved revisions, and usability during collaborative design exercises.

Required technology stack

Frontend:

- React
- TypeScript
- Vite

Backend:

- Node.js
- Fastify
- TypeScript

Database:

- PostgreSQL

Real-time communication:

- WebSockets

The current preferred diagram engine is React Flow ("@xyflow/react"), because the project is centred on nodes, connectors, technical components, and directed relationships.

Treat this as the default choice unless a material technical issue justifies reconsideration. Do not spend time reopening the general diagram-engine debate.

---

2. Deadline and development objective

I have approximately four days to produce a working model for a school project.

This is an extremely important constraint.

The objective is not to develop a production-ready SaaS application or implement every idea discovered in the research.

The objective is to deliver a functional, coherent, visually polished prototype that genuinely demonstrates the functionality promised in the original abstract.

The application should look like a complete product, not a collection of disconnected technical demonstrations.

The four-day implementation target is:

Day 1: Foundation

- Authentication.
- Workspace/dashboard.
- Diagram creation and opening.
- Basic diagram editor.
- Database persistence.

Day 2: Collaboration

- WebSocket connections.
- Room-based diagram synchronization.
- Multiple users editing the same diagram.
- Basic participant presence and cursors or selection indicators.

Day 3: Review functionality

- Contextual comments attached to diagram elements.
- Replies and comment resolution.
- Named revision snapshots.
- Basic revision comparison.
- Decision notes associated with diagrams or revisions.

Day 4: Completion

- UI polish.
- Error handling and empty states.
- Testing across multiple browser sessions.
- Sample network and architecture diagrams.
- Deployment and demonstration preparation.

The order may be adjusted based on dependencies, but the end goal must remain achievable within the deadline.

Do not expand this into an unnecessarily ambitious architecture.

---

3. Functional scope

Distinguish between the features required for the four-day working model and the future product vision.

Mandatory prototype capabilities

1. Authentication:

   - Registration.
   - Login.
   - Logout.
   - Basic authenticated access to workspaces.

2. Workspace and diagram management:

   - Create a workspace or project.
   - Create and open diagrams.
   - Persist and reload diagrams.

3. Diagram editing:

   - Nodes.
   - Shapes.
   - Text and labels.
   - Connectors and edges.
   - Move, edit and delete elements.
   - Basic technical elements such as routers, switches, firewalls, servers, databases and API services.

4. Real-time collaboration:

   - Multiple users can join the same diagram.
   - Diagram changes synchronize through WebSockets.
   - Basic participant presence.
   - Basic live cursor or selection activity.

5. Contextual communication:

   - Attach a comment to a diagram element.
   - Reply to comments.
   - Resolve discussions.

6. Revision history:

   - Save named revision snapshots.
   - Retrieve previous revisions.
   - Compare basic changes between two revisions.

7. Decision notes:

   - Record a decision with a title and explanation.
   - Associate it with a diagram or revision.

8. Persistence:

   - Preserve diagram data, comments, revisions and decisions in PostgreSQL.

The implementation can simplify the internals, provided that the user-facing workflow genuinely works.

For example:

- Manually saved revision snapshots are acceptable.
- A simple element-based revision comparison is acceptable.
- A server-authoritative WebSocket synchronization model is acceptable.
- Online participant indicators do not require a sophisticated distributed presence infrastructure.

Do not introduce CRDTs, offline synchronization, enterprise permissions or sophisticated collaboration machinery unless a verified implementation requirement makes them necessary.

Explicitly deferred functionality

The following are future product possibilities, not four-day MVP requirements:

- Advanced evidence management.
- Observation, hypothesis, test and action workflows.
- Live monitoring or infrastructure integrations.
- Full C4 architecture modelling.
- Advanced semantic or visual revision diffs.
- Branching and merging.
- Advanced presenter-following and break-away interactions.
- Voting and facilitation tools.
- Audio/video communication.
- AI-generated diagrams and summaries.
- Advanced notifications.
- Large template and stencil libraries.
- Enterprise authentication, SSO and administration.
- Advanced audit and compliance features.
- Extensive import/export interoperability.

Do not silently add these to the MVP.

Maintain a documented future-feature backlog so they remain available for subsequent development.

---

4. Existing research and product direction

A research document was previously created and uploaded as:

Parley-research.md

It contains approximately 334 lines and has a research snapshot dated 15 December 2026.

When available, read the actual document before making recommendations. Do not rely solely on this summary.

If the attachment is unavailable in this conversation, use the research summary below and do not pretend to have inspected the original file.

Competitors studied

Diagramming

- Excalidraw
- tldraw
- React Flow
- diagrams.net

Collaboration

- FigJam
- Miro
- Liveblocks

Technical architecture and decisions

- IcePanel
- Structurizr
- Eraser

Important research conclusions

The research identifies a potential product direction:

Parley should eventually become a technical session workspace that connects diagrams, evidence, discussions, actions and decisions into a durable decision trail.

Its potential differentiation is not simply providing a better drawing canvas.

It is preserving the reasoning behind technical problem-solving.

The proposed workflow is:

What we observe → What we think → What we will test → What we decided → What changed.

The research suggests that network troubleshooting is a promising initial use case, with software architecture review supported through the same collaboration engine.

However, this is a product hypothesis, not validated market demand.

Important design observations

- Excalidraw is a useful reference for approachable sketching and canvas interactions.
- tldraw demonstrates flexible canvas interaction and multiplayer concepts.
- React Flow is particularly suitable for structured node-and-edge editing.
- FigJam demonstrates contextual comments and the separation of persistent feedback from ephemeral participation.
- Miro demonstrates collaborative facilitation, attention management and voting.
- IcePanel demonstrates architecture models, typed feedback, drafts and decisions.
- Structurizr demonstrates Architecture Decision Records and architecture documentation.
- Eraser demonstrates technical diagramming and interoperability.

The prototype should borrow appropriate interaction patterns without attempting to recreate these products.

Future differentiating features

Keep these documented for future iterations:

- Evidence cards attached to components or relationships.
- Verified, assumed and unknown technical states.
- Observations, hypotheses and diagnostic tests.
- Links to logs, metrics, screenshots and external references.
- Baseline versus working-state diagrams.
- Decision records containing rationale, alternatives, consequences and dissent.
- Actions with owners and statuses.
- Follow, break-away and rejoin collaboration modes.
- Portable session reports.
- Evidence freshness and source provenance.
- Accessibility through non-canvas representations of important information.

The distinction between verified facts, assumptions, hypotheses and decisions should be preserved if these features are developed.

The full research report should remain a reference rather than becoming an implementation specification.

---

5. Critical requirement: Documentation-first project setup

This is especially important.

I do NOT want the first AI coding session to start implementing application functionality.

I want the first session to establish a well-organized project foundation that makes subsequent AI-assisted development consistent, maintainable and easy to hand over.

The first coding session should be dedicated to:

- Repository and project setup.
- Development tooling.
- Project instructions.
- Agent definitions.
- Documentation structure.
- Initial architectural decisions.
- Development roadmap.
- Project handover documentation.
- README and onboarding instructions.

No actual application features should be implemented in that session.

The setup should be proportional to a four-day project. Do not spend the entire deadline constructing an elaborate documentation bureaucracy.

A. Root-level AGENTS.md

Create a comprehensive root "AGENTS.md".

It should establish:

- Project identity and purpose.
- Required technology stack.
- Architecture overview.
- Repository conventions.
- Development commands.
- Coding standards.
- TypeScript conventions.
- Frontend and backend boundaries.
- API and WebSocket conventions.
- Database and migration rules.
- Testing requirements.
- Security requirements.
- Documentation requirements.
- Instructions for delegating work to subagents.
- Instructions for reviewing and integrating subagent output.
- Rules for modifying architecture.
- Rules for maintaining decisions and handovers.

The document must be actionable rather than generic.

Avoid duplicating all detailed documentation inside AGENTS.md. Link to the relevant documents.

B. agents/ directory

Create a dedicated "agents/" directory containing role-specific subagent instructions.

Do not create an excessive number of agents merely for appearance.

Determine the smallest useful set of specialised agents.

Potential roles include:

- Product and requirements analyst.
- UI/UX designer.
- Frontend engineer.
- Backend engineer.
- Real-time collaboration engineer.
- Database and persistence engineer.
- QA and test engineer.
- Code reviewer or integration reviewer.

These are candidate responsibilities, not a requirement to create eight separate agents.

Each agent definition should describe:

- Its responsibilities.
- Its area of ownership.
- Files or directories it may modify.
- Files or directories it must not modify without coordination.
- Inputs it must inspect before starting.
- Expected deliverables.
- Testing and verification responsibilities.
- Handover format.

Ensure agents do not accidentally modify overlapping files concurrently.

The main orchestrating agent should remain responsible for integration, architectural consistency and final acceptance.

If the coding harness supports subagent-specific model selection, recommend how to use appropriate models without assuming that all harnesses implement delegation identically.

C. Modular docs/ structure

This is a strong preference.

I want documentation organised like a modular system of navigable routes.

The root "docs/README.md" should serve as a documentation router or index.

Each major documentation folder should have its own README.md explaining:

- What the folder contains.
- Which documents belong there.
- When an agent should consult it.
- Which other documentation modules it links to.

Use a structure appropriate for this project.

For example, consider:

docs/
├── README.md
│
├── product/
│ ├── README.md
│ ├── requirements.md
│ ├── mvp-scope.md
│ ├── user-workflows.md
│ └── future-roadmap.md
│
├── design/
│ ├── README.md
│ ├── design-system.md
│ ├── information-architecture.md
│ └── interaction-specifications.md
│
├── architecture/
│ ├── README.md
│ ├── system-overview.md
│ ├── frontend-architecture.md
│ ├── backend-architecture.md
│ ├── database-model.md
│ └── realtime-protocol.md
│
├── decisions/
│ ├── README.md
│ ├── diagram-engine.md
│ ├── authentication-strategy.md
│ ├── persistence-strategy.md
│ └── synchronization-strategy.md
│
├── implementation/
│ ├── README.md
│ ├── development-roadmap.md
│ ├── task-breakdown.md
│ └── testing-strategy.md
│
├── research/
│ ├── README.md
│ └── research-summary.md
│
└── handover/
├── README.md
├── project-status.md
├── development-handover.md
└── known-issues.md

This is an illustrative starting structure. Refine it based on the actual project architecture.

Decision files: an important convention

Do not create a single continuously incrementing decision file.

I specifically want:

docs/decisions/
├── README.md
├── diagram-engine.md
├── realtime-synchronization.md
├── authentication.md
├── diagram-persistence.md
└── revision-history.md

Each decision should have its own descriptive filename.

A decision document should include:

- Title.
- Status: proposed, accepted, superseded or rejected.
- Date.
- Context and problem.
- Requirements and constraints.
- Options considered.
- Chosen approach.
- Reasoning.
- Consequences and trade-offs.
- Conditions that would justify reconsidering it.
- Related decisions and documents.

If a decision changes, update the existing decision's status and record its history or create a separately named superseding decision when appropriate.

Do not create "ADR-001", "ADR-002", "ADR-003" and so on as the mandatory naming convention.

The decision directory itself should act as a navigable collection.

D. Root project documentation

Include appropriate root-level files such as:

- "README.md"
- "AGENTS.md"
- ".env.example"
- ".gitignore"
- package/workspace configuration
- development scripts
- testing and linting configuration
- container setup, if appropriate

README.md must explain what Parley does, its core capabilities, the technology stack, architecture at a glance, setup instructions, environment variables and development commands.

Do not put real secrets into documentation or example files.

E. Project handover

Create a handover system that allows a fresh AI agent or conversation to understand the current project quickly.

At minimum, document:

- Project purpose.
- Current scope.
- Technology stack.
- Repository structure.
- Important architectural decisions.
- Current implementation status.
- Completed functionality.
- In-progress functionality.
- Known issues.
- Next recommended tasks.
- Commands required to run and test the project.
- Outstanding assumptions.

Handover documentation must be updated at meaningful milestones rather than becoming stale.

---

6. Architecture and engineering preferences

Use the original stack unless there is a compelling reason not to.

Prefer a simple architecture suitable for the four-day delivery.

The current technical direction is:

- React and TypeScript frontend.
- Fastify and TypeScript backend.
- PostgreSQL.
- React Flow for the technical diagram editor.
- WebSockets for realtime collaboration.
- JSONB for initially storing the diagram document is acceptable.
- Comments, revisions and decision notes can be separate relational entities.
- Presence information can remain in server memory.
- A simple server-authoritative WebSocket synchronization model is preferred for the prototype.

Stable IDs for diagram elements and edges are important because comments, revisions and decisions must be able to refer to them.

These are provisional decisions unless documented and validated during project setup.

Avoid:

- Premature microservices.
- Overengineering.
- Unnecessary libraries.
- Complicated abstractions.
- Multiple competing state-management systems.
- Unnecessary database normalization or denormalization.
- Building a custom diagram engine.
- Introducing Redis or other infrastructure without a concrete requirement.
- Implementing every future feature before the MVP works.

Prioritise working functionality and understandable code.

---

7. UI and presentation quality

A strong presentation is a requirement, not an optional final-day decoration.

The application should look like a coherent, modern software product.

The planned primary interfaces are:

1. Login and registration.
2. Workspace/dashboard.
3. Diagram editor and collaborative workspace.

The diagram workspace should have an intentional layout:

- Top navigation: workspace, diagram name, save status, collaborators and sharing.
- Left toolbar: selection, nodes, shapes, text and connectors.
- Central canvas: interactive technical diagram.
- Right inspector: contextual properties, comments and decisions.
- Bottom area or status bar: zoom, revision selection and activity state.

UI quality requirements:

- Consistent visual design system.
- Deliberate typography and spacing.
- Clear visual hierarchy.
- Good dark or light theme implementation.
- Responsive layout appropriate for a desktop-first technical editor.
- Attractive buttons, dialogs, menus and panels.
- Proper loading, empty, error and disconnected states.
- Clear feedback for saved and unsaved changes.
- No decorative controls that do nothing.
- Consistent icons and interaction patterns.
- Polished sample network and architecture diagrams.

The UI/UX agent should define the design direction and interaction specifications before large-scale frontend implementation.

However, do not make design preparation so elaborate that the coding deadline is compromised.

Use working prototypes and screenshots for iterative UI review wherever the harness supports them.

---

8. My preferred AI development workflow

I want to use a subagentic workflow to get the best result from AI-assisted coding.

I do not want one general-purpose agent independently attempting to design, implement, test and review the entire application in one enormous task.

Use an orchestrator with specialised, bounded tasks.

The preferred process for meaningful implementation tasks is:

1. Orchestrator inspects the repository and relevant documentation.
2. Orchestrator identifies the responsible specialist agent.
3. Agent receives the precise requirements, relevant context and file ownership boundaries.
4. Agent proposes its implementation plan.
5. Plan is reviewed before modifications.
6. Agent implements the assigned task.
7. Agent runs appropriate tests and checks.
8. Agent reports modified files, tests, limitations and outstanding issues.
9. Integration/review agent examines the result.
10. Orchestrator updates the documentation and project handover.

For tasks involving multiple independent areas, delegate them concurrently only when their file ownership and dependencies do not overlap.

Do not parallelise dependent tasks.

Do not permit agents to silently redesign established architectural decisions.

My coding-agent preferences

- Inspect before modifying.
- Provide implementation plans before substantial changes.
- Keep tasks small and independently verifiable.
- Prefer tests for meaningful behaviour.
- Review actual diffs.
- Avoid unrelated refactoring.
- Update documentation when behaviour or architecture changes.
- Never commit, push, create PRs or perform other Git publishing actions without my explicit permission.
- Report failed tests honestly.
- Do not claim a feature works without verifying it.

The selected model/harness is allowed to differ between specialised subagents, depending on capabilities and available configuration.

---

9. What I expect from you in this conversation

Do not produce a generic list of development tips.

I want you to use everything above to produce two exceptionally useful prompts and their execution instructions.

Deliverable A: Project Setup Prompt

This is intended for the first AI coding session.

It must instruct the coding agent to establish the project foundation.

It should cover:

- Repository inspection.
- Project initialization.
- Application directory structure.
- Frontend and backend scaffolding.
- Shared TypeScript types or packages, if appropriate.
- PostgreSQL development configuration.
- Development scripts.
- Linting, formatting and testing setup.
- Root AGENTS.md.
- Specialised agents/ instructions.
- Modular docs/ structure.
- Individual decision records.
- Project README.
- Initial project handover.
- MVP specification.
- Development roadmap.
- Architecture overview.
- UI direction and interaction specification.
- Initial technical assumptions and decision records.

The project setup session must NOT implement the actual application features.

It may create application entry points, placeholder components and minimal health-check infrastructure required to verify the setup, but it must not start implementing authentication, diagram editing, comments or collaboration.

The setup agent should finish by:

- Verifying that the project installs.
- Running the available development and validation commands.
- Verifying that the frontend and backend skeletons start.
- Checking the documentation structure.
- Updating the project handover.
- Reporting what was created and what remains.

The resulting repository must be ready for a separate implementation workflow.

Do not turn project setup into unnecessary architectural research.

Deliverable B: Project Coding Prompt

This is intended for subsequent coding-agent sessions after the setup has been completed.

It must instruct the orchestrator to:

- Read AGENTS.md.
- Read the relevant documentation indexes.
- Inspect the current project handover.
- Read applicable architecture and decision documents.
- Check the actual repository state instead of assuming the documentation is perfectly current.
- Implement the MVP in vertical slices.
- Delegate specialist tasks through the appropriate agents.
- Respect file ownership.
- Run tests.
- Review integrated results.
- Update documentation and handover.

The implementation should follow the four-day development objective.

The prompt should not try to implement all functionality in a single enormous operation.

Instead, it should allow controlled milestone-based progress:

1. Authentication, workspace and persistent diagram editing.
2. Realtime collaboration and presence.
3. Comments, revisions and decision notes.
4. UI polish, integration testing and deployment.

Provide an appropriate acceptance checklist for each milestone.

The prompt should distinguish mandatory functionality from future backlog items.

It should tell the orchestrator to prioritise finishing a fully connected user journey rather than creating many partially functional features.

---

10. Explain exactly how I should use the prompts

This is just as important as writing the prompts.

After producing both prompts, explain:

1. Which prompt I should give to my coding harness first.
2. Whether I should attach the research document and any other files.
3. Which instructions should be passed through AGENTS.md versus supplied directly in a task.
4. How the orchestrator should delegate tasks to subagents.
5. Which tasks should be done sequentially versus concurrently.
6. How I should review the agent's work.
7. How to avoid wasting the deadline on documentation or overengineering.
8. What I should ask the agent to show me after each milestone.

Explain the intended workflow in terms of concrete actions, not vague advice.

If the research file is available, make the coding agent read it during setup and incorporate its findings selectively into the product research and future backlog documentation.

Do not ask the agent to treat every research recommendation as a mandatory feature.

---

11. Important constraints on your response

- Do not start coding.
- Do not tell me to perform another extensive competitor-research phase.
- Do not expand the MVP unnecessarily.
- Do not discard the future-feature research.
- Do not replace the specified technology stack without a compelling reason.
- Do not generate an overcomplicated monorepo or documentation framework merely for aesthetics.
- Do not assume that subagent capabilities are identical across AI coding harnesses.
- Do not make the two prompts overlap in responsibility.
- Do not make the project setup prompt implement application features.
- Do not make the coding prompt blindly overwrite or recreate the setup.
- Do not ask me to repeat information already provided here.

Where technical details remain undecided, make practical recommendations suitable for this deadline, clearly identify assumptions, and incorporate accepted decisions into the setup prompt.

The most important distinction: the first AI coding session establishes the project's structure, instructions, architecture documentation and development workflow. The subsequent coding sessions implement the actual application using that established foundation.

I expect you to act as my technical project lead and AI development workflow designer, helping me get the best possible working school-project prototype within four days.
