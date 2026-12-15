# system overview

One React/Vite SPA calls one Fastify server. PostgreSQL is the sole durable store. Vite proxies /api and /ws locally. Production uses one HTTPS origin and one backend instance, optionally serving the frontend build through Fastify. S0 only exposes HTTP liveness.
