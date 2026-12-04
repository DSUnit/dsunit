# DSUnit Vendor Quirks (`@dsunit/ext-vendors`)

This package is the **open contribution zone for EV Charger OEMs**.

## How to Add Your Charger Model
1. Copy `src/example-acme.ts` to `src/<your-brand>-<model>.ts`.
2. Implement the `VendorQuirk` interface from `@dsunit/ocpp-core`.
3. Export your quirk from `src/index.ts`.
4. Run `pnpm typecheck` and open a Pull Request (with `git commit -s`).
