# DSUnit

**Open-source OCPP 1.6J sandbox, protocol inspector, and Lite CSMS for EV charger OEMs, small CPOs, and enthusiasts.**

DSUnit (`Diagnostic & Sandbox Unit`) is a lightweight, TypeScript-first platform designed to unite EV charging ecosystem engineers around a clean, vendor-neutral core.

---

## Core Mission

- **For Small CPOs & Home Enthusiasts (`app.dsunit.com`):** A zero-bloat Lite CSMS with guided charger onboarding, adaptive single-charger PWA controls (current slider, off-peak scheduling), RFID whitelist management, CSV session export, and Home Assistant / MQTT extensibility.
- **For Charger OEMs & QA Engineers (`/lab/ocpp`):** An instant OCPP 1.6J sandbox with real-time WebSocket JSON tracing, official JSON Schema validation, fault injection, automated remediation hints, and a fast-track PR workflow for vendor quirks.
- **For Payment / Kiosk Providers (`/lab/payment`):** A decoupled, hardware-agnostic integration sandbox for standalone payment kiosks and PSPs—DSUnit manages the physical charging session and metering events while never touching payment funds or financial compliance.
- **For Certified O&M & EMS Partners:** Standardized domain events, scoped RBAC for remote diagnostics, and a priority-based power arbitration interface.

---

## Repository Structure

```text
dsunit/
├── .github/                      # Governance: CODEOWNERS, RFC & Issue templates, CI workflows
├── docs/
│   └── ARCHITECTURE_CONTRACTS.md # Core interface constitution & anti-rewrite guidelines
├── packages/
│   ├── ocpp-core/                # [PROTECTED] Core contracts, state machine, event bus, plugin registry
│   └── extensions/               # [OPEN ZONE] Community & partner contributions
│       ├── vendors/              # OEM OCPP 1.6J quirks & vendor error code dictionaries
│       ├── payments/             # Standalone Kiosk & PSP adapters
│       └── ems/                  # Energy management & Home Assistant / MQTT bridges
├── apps/
│   ├── server/                   # Node.js + Hono + ws + Drizzle ORM backend (v0.1 target)
│   └── web/                      # React + Vite + Tailwind + PWA frontend (v0.1 target)
└── docker/
    └── docker-compose.example.yml
```

---

## Quick Start (Development)

**Prerequisites:** Node.js `>= 20` and `pnpm >= 9`.

```bash
# Install dependencies across all workspace packages
pnpm install

# Run strict TypeScript contract validation
pnpm typecheck

# Build all packages
pnpm build
```

---

## Contributing

We welcome contributions from charger OEMs, payment providers, O&M engineers, and smart-home enthusiasts!

- **Adding a Vendor Quirk or Payment Adapter?** Head straight to `packages/extensions/` and follow the reference templates—no RFC required.
- **Proposing a change to `packages/ocpp-core`?** Please open an **RFC Issue** first so we can review architectural impact before implementation.
- All commits require a **Developer Certificate of Origin (DCO)** sign-off (`git commit -s`).

See [CONTRIBUTING.md](./CONTRIBUTING.md) and [docs/ARCHITECTURE_CONTRACTS.md](./docs/ARCHITECTURE_CONTRACTS.md) for full details.

## License

Licensed under the [Apache License 2.0](./LICENSE).
