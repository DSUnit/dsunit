# DSUnit Web Console

The standalone React, TypeScript, Vite, Tailwind CSS, and React Router frontend.

```bash
# Start the API server in one terminal, then the frontend in another.
pnpm --filter @dsunit/server dev
pnpm --filter @dsunit/web dev
```

The Vite development server proxies `/api`, `/ocpp`, and `/ocpp-lab` to the server
on port 3000. Use `pnpm --filter @dsunit/web build` to generate `apps/web/dist`.
The server serves this build when present; otherwise its existing embedded
debug console and operations pages remain available.

The `/lab` OCPP test workspace is public and does not require an operations
account. Operations and service-partner workspaces require the existing
`dsunit_sid` session cookie.
