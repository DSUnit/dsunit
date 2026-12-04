---
name: "RFC: Core Architecture / Contract Proposal"
about: Propose a change to packages/ocpp-core, core interfaces, or system boundaries
title: "[RFC] "
labels: ["rfc", "architecture"]
assignees: ""
---

## 1. Summary
A concise description of the proposed change and the problem it solves.

## 2. Motivation & Ecosystem Impact
Which ecosystem roles benefit (OEMs, Small CPOs, Enthusiasts, Payment Kiosks, O&M, EMS)? Why can't this be solved inside `packages/extensions/`?

## 3. Proposed Interface / Contract Design
Include TypeScript interfaces, event payloads, or schema changes.

## 4. Backward Compatibility & Open-Core Boundary
- Does this introduce breaking changes to existing `VendorQuirk`, `PaymentBridge`, `AuthResolver`, or `PowerArbiter` contracts?
- Does this respect DSUnit's core rule of never handling payment funds or heavy financial compliance directly?

## 5. Alternatives Considered
Briefly explain other approaches considered and why they were not chosen.
