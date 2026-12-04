/**
 * Contract for Charger OEM Compatibility Adapters (packages/extensions/vendors/).
 * Isolates OCPP 1.6J firmware dialects and vendor error codes outside the core engine.
 */

export interface ChargerFingerprint {
  vendor: string;
  model: string;
  firmwareVersion?: string;
}

export interface VendorErrorDefinition {
  /** Human-readable description of the fault */
  description: string;
  /** Severity level for O&M alerting */
  severity: "info" | "warning" | "critical";
  /** Recommended remote or on-site remediation steps */
  remediation: string;
  /** Whether a remote Soft/Hard Reset typically clears this fault */
  remoteResetRecommended?: boolean;
}

export interface VendorQuirk {
  /** Unique adapter ID, e.g. "acme-wallbox-1.6j" */
  id: string;
  /** Human-readable OEM brand name */
  vendorName: string;
  /** Match predicate against BootNotification metadata */
  matches(fingerprint: ChargerFingerprint): boolean;

  /**
   * Optional inbound message normalizer (Charge Point -> DSUnit).
   * Example: fixing missing RFC 3339 timezone suffix or implicit kWh units.
   */
  normalizeInbound?(
    action: string,
    payload: Record<string, unknown>
  ): Record<string, unknown>;

  /**
   * Optional outbound message adapter (DSUnit -> Charge Point).
   * Example: adjusting SetChargingProfile stackLevel or rateUnit for strict firmware.
   */
  adaptOutbound?(
    action: string,
    payload: Record<string, unknown>
  ): Record<string, unknown>;

  /**
   * Optional dictionary mapping vendorErrorCode -> diagnostic & remediation guidance.
   * Shared by the OEM Debug Lab and Certified O&M Maintenance workflows.
   */
  errorCodes?: Record<string, VendorErrorDefinition>;
}
