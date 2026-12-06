# DSUnit Server (`@dsunit/server`)

v0.1 OCPP 1.6J WebSocket Gateway, Protocol Inspector, Chaos Sandbox, and Lite CSMS API.

## Quick Start

```bash
# 1. Start the API server and OCPP WebSocket gateway on :3000
pnpm --filter @dsunit/server dev

# 2. In a second terminal, start the React frontend with API/WebSocket proxies
pnpm --filter @dsunit/web dev

# 3. Optionally launch the built-in virtual charger simulator
pnpm --filter @dsunit/server sim
```

Open `http://localhost:5173` for the frontend during development. A production
build at `apps/web/dist` is served by the API server; without one, the existing
embedded debug console remains available at `http://localhost:3000`.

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
| `VENDOR_PASSWORD` | `vendor2026` | Password for the isolated `vendor_demo` Lab account |

When `DATABASE_URL` is set, the server creates its PostgreSQL tables on startup and restores
charger, session, RFID, work-order, payment, refund, and commercial configuration data. Without
it, the server continues to use the JSON repository for local development and tests.

## OEM Protocol Test Lab

The Lab runs on a separate OCPP endpoint and never creates production charger or charging-session
records. Only the `vendor` role can create or access Lab sessions; the demonstration account is
`vendor_demo` / `vendor2026` by default (override its password with `VENDOR_PASSWORD`). Log in
through `/api/ops/auth/login` before creating an isolated test session:

```http
POST /api/lab/sessions
Content-Type: application/json

{"vendor":"Example OEM","model":"AC-01","firmwareVersion":"1.0.0"}
```

The response contains a session-specific `websocketUrl`. Connect with OCPP 1.6J and run the
`BootNotification`, `Heartbeat`, `Authorize`, `StartTransaction`, and `MeterValues` tests. The
server can actively test `SetChargingProfile` and `Reset` by calling
`POST /api/lab/sessions/:id/commands` with `{"action":"Reset"}` or
`{"action":"SetChargingProfile"}` (custom OCPP payloads are also accepted). Session details and
the seven-case pass rate are available at `GET /api/lab/sessions/:id`.

Submit a test result to create an immutable report snapshot:
`POST /api/lab/sessions/:id/submit`. Reports are reviewed by the super administrator through
`GET /api/ops/lab-reports` and
`POST /api/ops/lab-reports/:id/review` with `{"decision":"approve","comment":"..."}` or
`{"decision":"reject","comment":"..."}`. Reviews are append-only audit entries; the report
snapshot and its SHA-256 integrity hash are not updated.

With JSON persistence, Lab state is written to `LAB_DATA_FILE` or
`<DATA_FILE>.lab.json`, independently of production state. With PostgreSQL, Lab sessions,
reports, and immutable review history use dedicated `lab_sessions`, `lab_reports`, and
`lab_report_audits` tables.

## Service Work Orders

The demo electrician account is `partner_mz` / `123456`. It uses the normal
`POST /api/ops/auth/login` flow and receives a `dsunit_sid` cookie. Partner sessions can only
access `/api/partner/work-orders` and authentication endpoints; Lab, operations, financial,
charger, and tariff APIs are denied. Vendor sessions are similarly restricted to Lab endpoints
and cannot access partner or operations APIs.

Operations can create and filter installation (`install`) or repair (`repair`) tickets under
`/api/ops/work-orders`; each order may target one or more registered chargers, or use the exclusive
`generalFault: true` marker. Create a repair ticket from a faulted charger at
`POST /api/ops/work-orders/from-fault`, assign a ticket at `POST /:id/assign`, and approve or
reject submissions at `POST /:id/review` (`decision: "approve" | "reject"`). Tenant admins are
restricted to their own organization.

Partners can list and view only tickets assigned to their login name, clock in at
`POST /api/partner/work-orders/:id/accept`, then submit `evidenceNotes` and HTTP(S)
`evidencePhotos` URLs at `POST /api/partner/work-orders/:id/submit`. Rejected tickets return to
`IN_PROGRESS` with the review reason appended to the evidence notes. Approved tickets become
`COMPLETED`.
