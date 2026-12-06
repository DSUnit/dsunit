# DSUnit Server (`@dsunit/server`)

v0.1 OCPP 1.6J WebSocket Gateway, Protocol Inspector, Chaos Sandbox, and Lite CSMS API.

## Quick Start

```bash
# 1. Start the server (HTTP API + Embedded Debug Console + OCPP WS Gateway on :3000)
pnpm --filter @dsunit/server dev

# 2. In a second terminal, launch the built-in virtual charger simulator
pnpm --filter @dsunit/server sim
```

Then open `http://localhost:3000` in your browser to inspect live OCPP 1.6J frames, trigger remote commands, adjust current limits, toggle fault injection, and export charging sessions to CSV.

## Connecting a Real OCPP 1.6J Charger

Point your charger's CSMS WebSocket URL to:

```text
ws://<host>:3000/ocpp/1.6/<organizationId>/<chargePointId>
```

Example: `ws://localhost:3000/ocpp/1.6/default-org/MY-AC-01`

## Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP + WebSocket listen port |
| `DATA_FILE` | `./data/dsunit-state.json` | JSON persistence file path (Option A repository) |
| `DATABASE_URL` | unset | PostgreSQL connection string; when set, PostgreSQL is used instead of JSON storage |
| `MAX_CHARGERS_PER_ORG` | `2` | Free-tier charger cap per org (`0` = unlimited) |
| `ELECTRICITY_RATE` | `0.28` | Default rate (EUR/kWh) for session cost estimation |

When `DATABASE_URL` is set, the server creates its PostgreSQL tables on startup and restores
charger, session, RFID, payment, refund, and commercial configuration data. Without it, the
server continues to use the JSON repository for local development and tests.
