import type { VendorQuirk } from "@dsunit/ocpp-core";

/**
 * Reference VendorQuirk template for OEM engineers.
 * Demonstrates:
 *  1. Matching a specific vendor/model fingerprint
 *  2. Normalizing a non-standard timestamp missing a UTC timezone suffix
 *  3. Providing an O&M diagnostic dictionary for vendorErrorCode values
 */
export const acmeWallboxQuirk: VendorQuirk = {
  id: "acme-wallbox-1.6j",
  vendorName: "AcmeEV",

  matches({ vendor, model }) {
    return (
      vendor.toLowerCase() === "acmeev" &&
      model.toLowerCase().startsWith("wb-ac")
    );
  },

  normalizeInbound(action, payload) {
    if (
      action === "MeterValues" &&
      typeof payload.timestamp === "string" &&
      !payload.timestamp.endsWith("Z") &&
      !payload.timestamp.includes("+")
    ) {
      return {
        ...payload,
        timestamp: `${payload.timestamp}Z`,
      };
    }
    return payload;
  },

  errorCodes: {
    E_RCD_TRIP: {
      description: "Internal Type-B RCD / DC leakage protection tripped.",
      severity: "critical",
      remediation:
        "Unplug vehicle, inspect cable insulation, and trigger a Hard Reset. If persistent, dispatch certified O&M technician.",
      remoteResetRecommended: true,
    },
  },
};
