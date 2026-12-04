# Contributing to DSUnit

Thank you for your interest in contributing to **DSUnit**! Our goal is to keep the core engine razor-thin and rock-solid while making it effortless for engineers across the EV charging industry to add adapters and improvements.

## Contribution Lanes

### Lane 1: Fast-Track Contributions (`packages/extensions/*`)
No RFC required. You can directly open a Pull Request for:
- **Charger OEM Quirks & Error Codes** (`packages/extensions/vendors/`)
- **Payment Kiosk / PSP Adapters** (`packages/extensions/payments/`)
- **EMS / Smart-Home Bridges** (`packages/extensions/ems/`)

Please follow the reference example inside each directory and ensure `pnpm typecheck` passes cleanly.

### Lane 2: Core Architecture & Contract Changes (`packages/ocpp-core/*`)
Changes to the OCPP state machine, core TypeScript interfaces, database schema, or security/RBAC boundaries affect the entire ecosystem.
1. Open an **RFC Issue** using the provided template before writing code.
2. Wait for architectural sign-off from the maintainer (`@dsunit-admin`).
3. Submit your PR referencing the approved RFC.

## Developer Certificate of Origin (DCO)

Every commit in a Pull Request must include a `Signed-off-by` line certifying that you have the right to submit the code under the Apache-2.0 license:

```bash
git commit -s -m "feat(vendors): add OCPP 1.6J quirk for Acme Wallbox"
```

## Pull Request Checklist

- [ ] Code and comments are written in clear English.
- [ ] `pnpm typecheck` and `pnpm build` succeed locally.
- [ ] All commits are signed off (`git commit -s`).
- [ ] Changes stay strictly within the intended package boundary (no vendor-specific hacks inside `packages/ocpp-core`).
