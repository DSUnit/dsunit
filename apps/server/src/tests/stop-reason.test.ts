import { describe, expect, it } from "vitest";
import { stopReasonLabel } from "../utils/stop-reason.js";

describe("stopReasonLabel", () => {
  it.each([
    ["USER_MANUAL_STOP", "远程主动停止"],
    ["Remote", "远程主动停止"],
    ["FORCE_CLOSED_BY_OPS", "强制停止"],
    ["LOW_BALANCE_AUTO_STOP", "费用耗尽停止"],
    ["Local", "刷卡/本地停止"],
    ["EVDisconnected", "拔枪停止"],
    ["PowerLoss", "断电/异常停止"],
    ["EmergencyStop", "急停停止"],
  ])("maps %s to %s", (reason, label) => {
    expect(stopReasonLabel(reason)).toBe(label);
  });

  it("preserves unknown OCPP stop reasons", () => {
    expect(stopReasonLabel("VendorStopReason")).toBe("VendorStopReason");
    expect(stopReasonLabel(undefined)).toBeUndefined();
  });
});
