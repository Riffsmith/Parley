# Demonstration and manual acceptance plan

This is the target S12 rehearsal, not an implemented seed command or an S0 acceptance claim. Sample creation and final commands are pending their authorised session. See [workflow](../product/user-workflows.md) and [task progress](task-breakdown.md).

## Preparation to deliver in S12

Provide deterministic, repeatable sample preparation for one network and one architecture diagram using committed migrations and a documented seed command. Keep passwords/secrets out of tracked files; use owner-chosen local credentials. Samples should have readable labels, sensible spacing and a small enough graph to explain in minutes. Document how repeated sample preparation avoids unwanted duplicates and never destroys unrelated data.

The local fallback uses PostgreSQL plus the single Fastify backend and Vite frontend (or a verified production frontend-serving path). It must not require a cloud account. Deployment is separately subject to explicit user permission. Record exact install, environment, database/migration/seed, build and start commands once implemented; never advertise pending commands as working.

## Owner-operated rehearsal

1. Start the documented local stack. Register two accounts in independent browser profiles/private contexts; only the owner operates them. Create a workspace and add the second registered email.
2. Open the network sample in both contexts. Confirm online participants and cursor or selection feedback. Save a named starting revision.
3. Edit different elements simultaneously and then the same property. Confirm both independent edits remain and the final shared value converges. Reload to verify durable state.
4. Attach a discussion to the firewall and another to an edge. Reply using the second account, resolve one, and delete the other anchor; its thread must remain readable as unavailable.
5. Save a second named revision; inspect the first read-only and compare added/removed/modified elements. Create a decision explaining the change and link the second revision.
6. Disconnect and reconnect one context using owner-controlled network tools. Confirm connection feedback, authoritative recovery and no false saved indication.
7. Attempt the copied diagram link from an unauthorised account; verify denial. Log out and confirm protected access requires authentication.
8. Reopen the architecture sample and repeat the shorter review path: edit → discussion → two snapshots/comparison → decision. Restart the API and verify records remain.

Request only relevant screenshots: shared workspace with participants and save state, an anchored thread, revision comparison and a linked decision. Additional error-state screenshots should correspond to a current defect. Agents may analyse owner-supplied images but cannot capture them or mark visual fixes accepted without owner confirmation.

Reserve the final third of Day 4 for this rehearsal and urgent fixes. Save the owner's result and any remaining limitations in the [latest report](../handover/latest-session-report.md). A failed deployment does not erase the need for a verified local fallback.
