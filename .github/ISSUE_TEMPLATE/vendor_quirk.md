---
name: "OEM Compatibility / Vendor Quirk Report"
about: Report an OCPP 1.6J dialect issue or request a vendor adapter
title: "[Vendor] <Brand> <Model>: "
labels: ["vendor-quirk", "ocpp-1.6j"]
assignees: ""
---

## Charger Metadata
- **Brand (`chargePointVendor`):**
- **Model (`chargePointModel`):**
- **Firmware Version (`firmwareVersion`):**

## Observed OCPP 1.6J Behavior
Describe the non-standard payload, missing field, or unexpected state transition.

## Sanitized OCPP Trace
> Please remove any passwords, tenant IDs, or private RFID tags before pasting.

```json
[2, "msg-id", "MeterValues", { }]
```

## Expected Behavior / Suggested Fix
- [ ] Firmware fix recommended on charger side
- [ ] Platform quirk adapter needed in `packages/extensions/vendors/`
