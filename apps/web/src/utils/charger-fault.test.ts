import { describe, expect, it } from "vitest";
import { connectorFaultReason } from "./charger-fault.js";

describe("connectorFaultReason", () => {
  it("translates known OCPP errors and includes device diagnostics", () => {
    expect(
      connectorFaultReason({
        errorCode: "HighTemperature",
        info: "温度传感器异常",
        vendorErrorCode: "TEMP-09",
      })
    ).toBe("过温保护 · 温度传感器异常 · TEMP-09");
  });

  it("falls back to the original error code and info for unknown errors", () => {
    expect(connectorFaultReason({ errorCode: "VendorSpecificFault", info: "检查电源模块" }))
      .toBe("VendorSpecificFault · 检查电源模块");
  });
});
