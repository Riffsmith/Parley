# Design

Load this module before implementing a screen, canvas interaction or visual correction. These are planned specifications; Session 0 does not implement product screens.

- [Design system](design-system.md) is authoritative for visual rules and component states.
- [Information architecture](information-architecture.md) defines screen structure, navigation and wireframes.
- [Interaction specifications](interaction-specifications.md) defines control behaviour, failure states and owner-assisted verification.

Required behaviour and scope remain in [product requirements](../product/requirements.md) and [MVP scope](../product/mvp-scope.md). Persistence and synchronization semantics belong to [architecture](../architecture/README.md). A design recommendation cannot add scope.

The light theme is the sole prototype theme. Use Tailwind CSS, Lucide icons and a small number of accessible primitives when implementation begins. No decorative controls without a planned action.

Only the project owner may operate a browser, capture screenshots or perform visual verification. Agents may review owner-supplied screenshots. Implementation completion must remain distinct from manual acceptance; use `IMPLEMENTED_AWAITING_USER_VERIFICATION` until the owner confirms the relevant interface.
