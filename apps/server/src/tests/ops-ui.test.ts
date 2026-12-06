import { describe, expect, it } from "vitest";
import { renderOpsDashboardHtml } from "../api/ops-ui.js";

describe("legacy operations dashboard charger registration controls", () => {
  it("omits registration controls for non-platform administrators", () => {
    const html = renderOpsDashboardHtml(false);

    expect(html).not.toContain("平台设备入网登记");
    expect(html).not.toContain('id="regChargerModal"');
    expect(html).not.toContain('id="regCpId"');
  });

  it("renders the registration form for platform administrators", () => {
    const html = renderOpsDashboardHtml(true);

    expect(html).toContain("平台设备入网登记");
    expect(html).toContain('id="regChargerModal"');
    expect(html).toContain('id="regCpId"');
  });
});
