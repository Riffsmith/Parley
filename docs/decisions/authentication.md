# authentication

Status: accepted  
Date: 2026-12-15

**Context and problem.** Authenticate members.

**Requirements and constraints.** Meet the [approved prototype scope](../product/mvp-scope.md) within four days on the required stack.

**Options considered.** JWT versus server sessions.

**Chosen approach.** Use opaque random tokens with SHA-256 hashes in PostgreSQL, and salted scrypt password hashes using Node crypto. Use HttpOnly, host-only, SameSite=Lax cookies with Path=/, Secure in HTTPS and a seven-day absolute expiry. Regenerate on login, delete on logout, use generic login errors and rate limit auth. Enforce exact request Origin for unsafe methods and socket upgrades.

**Reasoning.** Durable revocation and simple same-origin requests.

**Consequences and trade-offs.** Requires database lookup and explicit socket invalidation.

**Implementation notes (S1).** Cookie name `parley_session`; scrypt format `scrypt$N$r$p$saltBase64url$hashBase64url` with N=16384, r=8, p=1 and a 16-byte random salt; 32-byte random session tokens stored only as SHA-256 hex hashes; expired session rows are deleted on lookup; registration also establishes a session; auth endpoints rate limit 20 attempts per 60 seconds per IP.

**Reconsider when.** Deployment requires cross-origin identity.

**Related.** [Technical contract](../architecture/api-contracts.md).
