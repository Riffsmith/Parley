# Connected user workflows

These are target workflows governed by [requirements](requirements.md), not current implementation claims. Detailed controls belong in [interaction specifications](../design/interaction-specifications.md).

## Network troubleshooting

1. The owner registers, creates a workspace and adds a colleague who has registered separately.
2. Open the sample network diagram: router → firewall → switch → server → database. Name the starting snapshot “Before routing review”.
3. Both members open the diagram. One moves and labels the firewall while the other edits a different server label; both changes remain visible and persist.
4. Select the firewall or its outgoing edge, add a question, reply from the other account and resolve the thread after agreeing a change.
5. Save “Proposed routing correction”; compare it with the starting snapshot and inspect added, removed or modified elements.
6. Record a decision explaining the proposed correction and link the new snapshot. Reopen the workspace to recover the design and reasoning. No real network change is executed by Parley.

## Architecture review

1. Reuse the workspace membership and open the architecture sample: client → API service → server → database.
2. Save a starting snapshot. Discuss the API-to-database edge and update the design collaboratively using the small palette.
3. Save a named proposed-design snapshot and compare it to the original in a read-only history view.
4. Add a decision with title and explanation linked to the proposed snapshot; resolve the associated thread.
5. A participant returns later and can read the current diagram, retained discussion, before/after changes and decision.

## Failure paths that belong to the workflow

A nonmember opening a copied link gets access denial, not a partial diagram. Expired sessions return the user to authentication without falsely claiming unsaved work is saved. Disconnection shows connection state and disables durable editing until authoritative resynchronization; unresolved operations are disclosed. Deleted anchors retain discussions. Failed writes retain relevant form input and offer a deliberate retry.

The owner performs browser checks; agents provide precise instructions and may inspect owner-supplied screenshots. See [demonstration plan](../implementation/demonstration-plan.md).
