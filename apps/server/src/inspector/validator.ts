import type { ValidationIssue } from "../storage/types.js";

const RFC3339_REGEX =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const VALID_CONNECTOR_STATUSES = new Set([
  "Available",
  "Preparing",
  "Charging",
  "SuspendedEVSE",
  "SuspendedEV",
  "Finishing",
  "Reserved",
  "Unavailable",
  "Faulted",
]);

/**
 * OCPP 1.6J Protocol Compliance Inspector & Automated Remediation Engine.
 * Checks common real-world firmware bugs and produces actionable fix suggestions.
 */
export function validateOcpp16Payload(
  action: string,
  payload: unknown
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    issues.push({
      field: "$",
      severity: "error",
      message: "OCPP 1.6J payload must be a JSON object.",
      remediation: "Ensure the 4th element of the CALL frame is a JSON object `{}`.",
    });
    return issues;
  }

  const data = payload as Record<string, unknown>;

  if (typeof data.timestamp === "string" && !RFC3339_REGEX.test(data.timestamp)) {
    issues.push({
      field: "timestamp",
      severity: "error",
      message: `Timestamp "${data.timestamp}" is not valid RFC 3339 (missing timezone suffix).`,
      remediation:
        "OCPP 1.6J requires UTC/offset suffixes (e.g. '2026-12-04T12:00:00Z'). Update charger firmware time formatting or add a VendorQuirk normalizer.",
    });
  }

  switch (action) {
    case "BootNotification": {
      if (typeof data.chargePointVendor !== "string" || data.chargePointVendor.length === 0) {
        issues.push({
          field: "chargePointVendor",
          severity: "error",
          message: "Missing required string field 'chargePointVendor'.",
          remediation: "Populate chargePointVendor (max 20 chars) in BootNotification.req.",
        });
      } else if (data.chargePointVendor.length > 20) {
        issues.push({
          field: "chargePointVendor",
          severity: "warning",
          message: `chargePointVendor exceeds 20-char OCPP 1.6J limit (${data.chargePointVendor.length} chars).`,
          remediation: "Truncate chargePointVendor to <= 20 characters for strict CSMS compatibility.",
        });
      }
      if (typeof data.chargePointModel !== "string" || data.chargePointModel.length === 0) {
        issues.push({
          field: "chargePointModel",
          severity: "error",
          message: "Missing required string field 'chargePointModel'.",
          remediation: "Populate chargePointModel (max 20 chars) in BootNotification.req.",
        });
      }
      break;
    }

    case "StatusNotification": {
      if (typeof data.connectorId !== "number" || data.connectorId < 0) {
        issues.push({
          field: "connectorId",
          severity: "error",
          message: "connectorId must be a non-negative integer.",
          remediation: "Send integer connectorId (0 for charge point, >= 1 for connectors).",
        });
      }
      if (typeof data.status !== "string" || !VALID_CONNECTOR_STATUSES.has(data.status)) {
        issues.push({
          field: "status",
          severity: "error",
          message: `Invalid OCPP 1.6J ChargePointStatus: "${String(data.status)}".`,
          remediation: `Use one of: ${Array.from(VALID_CONNECTOR_STATUSES).join(", ")}.`,
        });
      }
      if (typeof data.errorCode !== "string") {
        issues.push({
          field: "errorCode",
          severity: "error",
          message: "Missing required field 'errorCode'.",
          remediation: "Send 'NoError' when no fault is present.",
        });
      }
      break;
    }

    case "Authorize": {
      if (typeof data.idTag !== "string" || data.idTag.length === 0 || data.idTag.length > 20) {
        issues.push({
          field: "idTag",
          severity: "error",
          message: "idTag must be a non-empty string with max length 20.",
          remediation: "Ensure RFID UID is hex/ASCII encoded within 20 characters.",
        });
      }
      break;
    }

    case "StartTransaction": {
      if (typeof data.connectorId !== "number" || data.connectorId < 1) {
        issues.push({
          field: "connectorId",
          severity: "error",
          message: "StartTransaction connectorId must be >= 1.",
          remediation: "Transactions cannot start on connector 0; send connectorId >= 1.",
        });
      }
      if (typeof data.meterStart !== "number" || !Number.isInteger(data.meterStart)) {
        issues.push({
          field: "meterStart",
          severity: "error",
          message: "meterStart must be an integer (Wh).",
          remediation: "Convert float kWh readings to integer Wh before sending StartTransaction.",
        });
      }
      if (typeof data.timestamp !== "string") {
        issues.push({
          field: "timestamp",
          severity: "error",
          message: "Missing required field 'timestamp'.",
          remediation: "Include ISO-8601 UTC timestamp in StartTransaction.req.",
        });
      }
      break;
    }

    case "MeterValues": {
      if (!Array.isArray(data.meterValue) || data.meterValue.length === 0) {
        issues.push({
          field: "meterValue",
          severity: "error",
          message: "meterValue must be a non-empty array.",
          remediation: "Wrap sampled values inside at least one { timestamp, sampledValue: [...] } entry.",
        });
      } else {
        for (const mv of data.meterValue) {
          if (mv && typeof mv === "object") {
            const mvObj = mv as Record<string, unknown>;
            if (typeof mvObj.timestamp === "string" && !RFC3339_REGEX.test(mvObj.timestamp)) {
              issues.push({
                field: "meterValue[].timestamp",
                severity: "error",
                message: `MeterValue timestamp "${mvObj.timestamp}" lacks RFC 3339 timezone.`,
                remediation: "Append 'Z' (UTC) to all MeterValue timestamps.",
              });
            }
            if (Array.isArray(mvObj.sampledValue)) {
              for (const sv of mvObj.sampledValue) {
                if (sv && typeof sv === "object") {
                  const svObj = sv as Record<string, unknown>;
                  if (svObj.unit === undefined && (svObj.measurand === undefined || svObj.measurand === "Energy.Active.Import.Register")) {
                    issues.push({
                      field: "meterValue[].sampledValue[].unit",
                      severity: "warning",
                      message: "Omitted 'unit' on energy measurand (defaults to Wh per OCPP 1.6J).",
                      remediation: "Explicitly send unit: 'Wh' or 'kWh' to prevent 1000x billing discrepancies.",
                    });
                  }
                }
              }
            }
          }
        }
      }
      break;
    }

    case "StopTransaction": {
      if (typeof data.transactionId !== "number") {
        issues.push({
          field: "transactionId",
          severity: "error",
          message: "Missing integer 'transactionId'.",
          remediation: "Return the exact transactionId received from StartTransaction.conf.",
        });
      }
      if (typeof data.meterStop !== "number" || !Number.isInteger(data.meterStop)) {
        issues.push({
          field: "meterStop",
          severity: "error",
          message: "meterStop must be an integer (Wh).",
          remediation: "Send cumulative energy register as an integer in Wh.",
        });
      }
      break;
    }

    default:
      break;
  }

  return issues;
}
