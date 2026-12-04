# DSUnit Architecture Contracts (v0.1 Constitution)

This document defines the immutable architectural boundaries and TypeScript extension contracts of **DSUnit**. Its purpose is to keep the core engine minimal and stable while allowing engineers across the EV charging value chain (OEMs, Payment Kiosk providers, O&M teams, EMS/smart-home developers) to contribute independently without triggering core rewrites.

---

## 1. Architectural Philosophy

1. **Modular Monolith First:** The entire open-source platform compiles into a single TypeScript/Docker runtime (`docker compose up`), ensuring 100% parity between the hosted sandbox (`dsunit.com`) and self-hosted deployments.
2. **Ports & Adapters (Hexagonal Boundary):** `packages/ocpp-core` owns only the WebSocket gateway, OCPP 1.6J state machine, objective energy metering, and the internal event bus. All vendor quirks, payment gateways, and energy algorithms live outside the core in `packages/extensions/`.
3. **DSUnit Never Touches Money:** Payment providers and standalone Kiosks integrate via standard session control APIs and metering webhooks. Financial compliance (PCI-DSS, invoicing, VAT, chargebacks) stays strictly on the payment partner's side.
4. **Open-Core Ready:** Core packages and standard adapters remain **Apache-2.0**. Commercial/enterprise modules (multi-tenant SLA dashboards, OCPI roaming hubs, managed settlement) attach via the `DSUnitPlugin` registry without forking the core.

---

## 2. The Four Anti-Rewrite Pillars (v0.1 Foundations)

Even before full payment, O&M, or EMS modules are built, v0.1 enforces four structural constraints:

| Pillar | Purpose | v0.1 Contract Enforcement |
| :--- | :--- | :--- |
| **1. Session Provenance** | Support Kiosk & roaming billing without schema rewrite | Every session carries `triggerSource` (`rfid` \| `cpo_ui` \| `payment_kiosk` \| `roaming` \| `api`) and `externalRefId`. |
| **2. Domain Event Bus** | Decouple OCPP protocol handling from downstream workflows | Core emits immutable `DomainEvent` records (`charger.faulted`, `session.started`, `session.meter_updated`, `session.stopped`). |
| **3. Organization RBAC** | Enable certified O&M teams & multi-staff CPOs | Chargers belong to `organizationId` (never a single `userId`), with scoped roles (`owner` \| `operator` \| `technician`). |
| **4. Pluggable Arbiters** | Prevent conflicts between roaming, local RFID, and EMS | Authorization delegates to `AuthResolver`; current limiting delegates to `PowerArbiter` with explicit priority levels. |

---

## 3. Core Extension Contracts

All canonical TypeScript definitions live in `packages/ocpp-core/src/contracts/`:

- **`VendorQuirk` (`vendor.ts`):** Normalizes inbound/outbound OCPP 1.6J dialects per `vendor` + `model` + `firmwarePattern` and provides a `vendorErrorCodes` diagnostic dictionary for O&M teams.
- **`PaymentBridge` (`payment.ts`):** Standard interface for standalone Kiosks and PSPs to trigger remote sessions with an `externalRefId` and receive verified metering events for settlement.
- **`AuthResolver` (`auth.ts`):** Chainable authorization pipeline supporting local RFID whitelists, Free Vending mode, Tap-to-Add learning, and future OCPI roaming plugins.
- **`PowerArbiter` (`power.ts`):** Resolves competing current/power limits (e.g., manual PWA slider vs. site load balancing vs. Home Assistant solar surplus) using deterministic priorities before issuing `SetChargingProfile`.
- **`DomainEvent` (`events.ts`):** Strongly typed event envelope for webhooks, O&M fault tickets, and MQTT bridges.
