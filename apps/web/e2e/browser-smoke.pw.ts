import { expect, test, type Page } from "@playwright/test";

declare global {
  interface Window {
    dsunitLabSocket?: WebSocket;
  }
}

async function signIn(page: Page, username: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("用户名").fill(username);
  await page.getByLabel("密码").fill(password);
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("button", { name: "退出" })).toBeVisible();
}

async function signOut(page: Page) {
  await page.getByRole("button", { name: "退出" }).click();
  await expect(page.getByLabel("用户名")).toBeVisible();
}

test("Docker browser smoke: auth, operations, partner, and OCPP lab", async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedResponses: string[] = [];

  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => pageErrors.push(error.message));
  page.on("response", (response) => {
    if (response.status() >= 400) {
      failedResponses.push(`${response.status()} ${response.request().method()} ${response.url()}`);
    }
  });

  try {
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "登录账号" })).toBeVisible();
    await expect(page.getByLabel("用户名")).toBeVisible();

    await signIn(page, "admin", "dsunit2026");
    await expect(page).toHaveURL(/\/ops\/overview$/);
    await expect(page.getByRole("heading", { name: "总览与设备监控" })).toBeVisible();
    await expect(page.getByText("控制台", { exact: true })).toHaveCount(0);
    await expect(page.getByText("图形视图", { exact: true })).toHaveCount(0);
    await expect(page.getByText("列表视图", { exact: true })).toHaveCount(0);
    await expect(page.getByText("当日绿电折算·减碳")).toHaveCount(0);
    await expect(page.getByText("等效公益植树")).toHaveCount(0);
    await expect(page.getByText("当月电量")).toBeVisible();
    await expect(page.getByText("当月营收")).toBeVisible();
    await expect(page.locator("div.rounded-2xl").first()).not.toContainText("default-org");

    await page.getByRole("button", { name: "新建场站" }).click();
    const orgIdInput = page.getByLabel("场站 ID");
    await expect(orgIdInput).toHaveValue("site-004");
    await page.getByLabel("场站名称").fill("浏览器测试场站");
    const stationAdminInput = page.getByLabel("新建并绑定场站管理员账号（必选）");
    await expect(stationAdminInput).toHaveJSProperty("required", true);
    await page.getByRole("button", { name: "确认创建场站" }).click();
    await expect(stationAdminInput).toBeFocused();
    await stationAdminInput.fill("pw_station_admin");
    await page.getByLabel("管理员初始密码").fill("station-password");
    await page.getByRole("button", { name: "确认创建场站" }).click();
    await expect(page.getByText("场站已创建")).toBeVisible();
    await expect(page.getByRole("heading", { name: "浏览器测试场站" })).toBeVisible();

    await signOut(page);
    await signIn(page, "pw_station_admin", "station-password");
    const stationScope = await page.evaluate(async () => {
      const response = await fetch("/api/ops/overview");
      if (!response.ok) throw new Error(`Station overview failed: ${response.status}`);
      return (await response.json()) as { orgId: string; user: { role: string; orgId: string } };
    });
    expect(stationScope).toMatchObject({
      orgId: "site-004",
      user: { role: "tenant_admin", orgId: "site-004" },
    });

    await signOut(page);
    await signIn(page, "admin", "dsunit2026");
    await page.getByLabel("选择管理场站").selectOption("default-org");

    await page.getByRole("button", { name: "平台设备入网登记" }).click();
    await expect(page.getByLabel("登记至当前场站")).toHaveValue(
      "梅州东山优能 · 试点1号场"
    );
    await expect(page.getByText("目标运营商 / 场站")).toHaveCount(0);
    await page.getByPlaceholder("桩号 / SN").fill("PW-CONFIG-01");
    await page.getByPlaceholder("例如：A 区 01 号位").fill("A 区 01 号位");
    await page.getByRole("button", { name: "确认登记" }).click();
    const firstProvisionButton = page.getByRole("button", {
      name: "PW-CONFIG-01 · 查看配置 / 桩贴",
    });
    await expect(firstProvisionButton).toBeVisible();
    await expect(page.getByText("设备鉴权密钥（Basic Auth）")).toBeVisible();
    await expect(page.getByRole("link", { name: "打开 H5 扫码测试页" })).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();

    await page.getByRole("button", { name: "平台设备入网登记" }).click();
    await page.getByPlaceholder("桩号 / SN").fill("PW-CONFIG-02");
    await page.getByPlaceholder("例如：A 区 01 号位").fill("A 区 02 号位");
    await page.getByRole("button", { name: "确认登记" }).click();
    await page.getByRole("button", { name: "关闭", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "PW-CONFIG-01 · 查看配置 / 桩贴" })
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "PW-CONFIG-02 · 查看配置 / 桩贴" })
    ).toBeVisible();
    await page.getByRole("button", { name: "PW-CONFIG-01 · 查看配置 / 桩贴" }).click();
    await expect(page.getByText(/\/ocpp\/1\.6\/default-org\/PW-CONFIG-01/)).toBeVisible();
    await expect(page.getByRole("button", { name: "打印桩贴" })).toBeVisible();
    await page.getByRole("button", { name: "关闭", exact: true }).click();

    await signOut(page);
    await signIn(page, "pilot_mz", "123456");
    await expect(page.getByRole("button", { name: "平台设备入网登记" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "打开 H5 扫码测试页" })).toHaveCount(0);
    await signOut(page);
    await signIn(page, "admin", "dsunit2026");
    await page.getByLabel("选择管理场站").selectOption("default-org");

    await page.getByRole("link", { name: /订单与计费分账/ }).click();
    await expect(page.getByRole("heading", { name: "订单与计费分账" })).toBeVisible();
    await page.getByRole("link", { name: /服务工单管理/ }).click();
    await expect(page.getByRole("heading", { name: "服务工单管理" })).toBeVisible();
    const chargerSelection = page.getByLabel("充电桩编号（可多选）");
    const selectedChargerValues = () =>
      chargerSelection.locator("option:checked").evaluateAll((options) =>
        options.map((option) => (option as HTMLOptionElement).value)
      );
    await expect.poll(selectedChargerValues).toEqual(["__general__"]);
    await expect(chargerSelection.locator('option[value="__general__"]')).toHaveText("通用");
    await chargerSelection.selectOption(["PW-CONFIG-01"]);
    await expect.poll(selectedChargerValues).toEqual(["PW-CONFIG-01"]);
    await chargerSelection.selectOption("__general__");
    await expect.poll(selectedChargerValues).toEqual(["__general__"]);

    const order = await page.evaluate(async () => {
      const response = await fetch("/api/ops/work-orders", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          organizationId: "default-org",
          chargePointIds: ["PW-CONFIG-01", "PW-CONFIG-02"],
          generalFault: false,
          type: "install",
          title: "Playwright 安装验收工单",
          description: "浏览器冒烟测试使用的临时工单",
        }),
      });
      if (!response.ok) throw new Error(`Create work order failed: ${response.status}`);
      return (await response.json()) as { id: string };
    });
    await signOut(page);
    await signIn(page, "pilot_mz", "123456");
    const operatorDispatchResponse = await page.context().request.post(
      new URL(`/api/ops/work-orders/${encodeURIComponent(order.id)}/assign`, page.url()).toString(),
      { data: { assigneePartner: "partner_mz" } }
    );
    expect(operatorDispatchResponse.status()).toBe(403);
    await page.goto("/ops/work-orders");
    await expect(page.getByRole("heading", { name: "服务工单管理" })).toBeVisible();
    await expect(page.getByRole("button", { name: "派单", exact: true })).toHaveCount(0);

    await signOut(page);
    await signIn(page, "admin", "dsunit2026");
    const adminDispatchResponse = await page.context().request.post(
      new URL(`/api/ops/work-orders/${encodeURIComponent(order.id)}/assign`, page.url()).toString(),
      { data: { assigneePartner: "partner_mz" } }
    );
    expect(adminDispatchResponse.status()).toBe(200);
    const assignedOrder = (await adminDispatchResponse.json()) as {
      partnerName: string;
      dispatchedAt: string;
    };
    expect(assignedOrder.partnerName).toBeTruthy();
    expect(assignedOrder.dispatchedAt).toBeTruthy();
    await page.goto("/ops/work-orders");
    await expect(page.getByText(/平台派单时间/)).toBeVisible();

    await signOut(page);
    await signIn(page, "partner_mz", "123456");
    await expect(page).toHaveURL(/\/partner$/);
    await expect(page.getByRole("heading", { name: "安装服务工作台" })).toBeVisible();
    await expect(page.getByRole("link", { name: "桩企测试" })).toHaveCount(0);
    const partnerLabResponse = await page.context().request.post(
      new URL("/api/lab/sessions", page.url()).toString(),
      { data: { vendor: "Forbidden", model: "Forbidden", firmwareVersion: "1" } }
    );
    expect(partnerLabResponse.status()).toBe(403);
    await page.goto("/lab");
    await expect(page).toHaveURL(/\/partner$/);
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("待接单", { exact: true }).first()).toBeVisible();
    const workOrderCard = page.locator("article").filter({ hasText: "Playwright 安装验收工单" });
    await expect(workOrderCard).toBeVisible();
    await workOrderCard.getByRole("button", { name: "确认接单" }).click();
    await workOrderCard.getByRole("button", { name: "填写施工与验收材料" }).click();
    await workOrderCard.getByLabel("施工说明").fill("已完成安装并补充通电检查记录");
    await workOrderCard.getByLabel("现场凭证图片链接").fill("https://example.invalid/evidence-before.jpg");
    await workOrderCard.getByRole("button", { name: "提交验收申请" }).click();
    await expect(page.getByText("验收申请已提交")).toBeVisible();

    await signOut(page);
    await signIn(page, "admin", "dsunit2026");
    await page.evaluate(async (orderId) => {
      const response = await fetch(`/api/ops/work-orders/${encodeURIComponent(orderId)}/review`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision: "reject", reason: "请补充设备铭牌与绝缘测试凭证" }),
      });
      if (!response.ok) throw new Error(`Reject work order failed: ${response.status}`);
    }, order.id);

    await signOut(page);
    await signIn(page, "partner_mz", "123456");
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByText("已驳回", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("请补充设备铭牌与绝缘测试凭证")).toBeVisible();
    await workOrderCard.getByLabel("施工说明").fill("已补充设备铭牌与绝缘测试材料");
    await workOrderCard.getByLabel("现场凭证图片链接").fill("https://example.invalid/evidence-after.jpg");
    await workOrderCard.getByRole("button", { name: "提交验收申请" }).click();
    await expect(page.getByText("验收申请已提交")).toBeVisible();

    await signOut(page);
    await signIn(page, "vendor_demo", "vendor2026");
    await expect(page).toHaveURL(/\/lab$/);
    const vendorOpsResponse = await page.context().request.get(
      new URL("/api/ops/overview", page.url()).toString()
    );
    expect(vendorOpsResponse.status()).toBe(403);
    await page.goto("/partner");
    await expect(page).toHaveURL(/\/lab$/);
    await page.setViewportSize({ width: 1280, height: 900 });
    await expect(page.getByRole("heading", { name: "OCPP 1.6J 协议测试台" })).toBeVisible();
    await page.getByLabel("设备厂商").fill("Browser Smoke OEM");
    await page.getByLabel("设备型号").fill("PW-CHARGER-01");
    await page.getByLabel("固件版本").fill("1.0.0");
    const sessionResponse = page.waitForResponse(
      (response) =>
        response.request().method() === "POST" &&
        new URL(response.url()).pathname === "/api/lab/sessions"
    );
    await page.getByRole("button", { name: "创建测试会话" }).click();
    const session = (await (await sessionResponse).json()) as {
      id: string;
      websocketUrl: string;
      vendor: string;
      model: string;
      firmwareVersion: string;
    };

    await page.evaluate(async (labSession) => {
      const socket = new WebSocket(labSession.websocketUrl, "ocpp1.6");
      window.dsunitLabSocket = socket;
      let nextId = 0;
      const pending = new Map<string, (payload: Record<string, unknown>) => void>();
      socket.addEventListener("message", (event) => {
        const frame = JSON.parse(String(event.data)) as unknown[];
        if (frame[0] === 3) {
          const resolve = pending.get(String(frame[1]));
          if (resolve) {
            pending.delete(String(frame[1]));
            resolve((frame[2] ?? {}) as Record<string, unknown>);
          }
        } else if (frame[0] === 2) {
          socket.send(JSON.stringify([3, frame[1], { status: "Accepted" }]));
        }
      });
      await new Promise<void>((resolve, reject) => {
        socket.addEventListener("open", () => resolve(), { once: true });
        socket.addEventListener("error", () => reject(new Error("Lab charger WebSocket connection failed")), { once: true });
      });
      const call = (action: string, payload: Record<string, unknown>) =>
        new Promise<Record<string, unknown>>((resolve, reject) => {
          const id = `browser-${++nextId}`;
          const timer = window.setTimeout(() => {
            pending.delete(id);
            reject(new Error(`Timed out waiting for ${action}`));
          }, 10_000);
          pending.set(id, (result) => {
            window.clearTimeout(timer);
            resolve(result);
          });
          socket.send(JSON.stringify([2, id, action, payload]));
        });

      const boot = await call("BootNotification", {
        chargePointVendor: labSession.vendor,
        chargePointModel: labSession.model,
        firmwareVersion: labSession.firmwareVersion,
      });
      if (boot.status !== "Accepted") throw new Error("BootNotification was not accepted");
      await call("Heartbeat", {});
      await call("Authorize", { idTag: "PW-LAB-TAG" });
      const transaction = await call("StartTransaction", {
        connectorId: 1,
        idTag: "PW-LAB-TAG",
        meterStart: 10_000,
        timestamp: new Date().toISOString(),
      });
      if (typeof transaction.transactionId !== "number") {
        throw new Error("StartTransaction did not return a transaction ID");
      }
      await call("MeterValues", {
        connectorId: 1,
        transactionId: transaction.transactionId,
        meterValue: [{ sampledValue: [{ value: "10000", unit: "Wh" }] }],
      });
    }, session);

    await expect(page.getByText("设备在线")).toBeVisible();
    await page.getByRole("button", { name: "开始联调测试" }).click();
    await expect(page.getByText("SetChargingProfile was accepted by the test charger.")).toBeVisible();
    await expect(page.getByText("Reset was accepted by the test charger.")).toBeVisible();
    await page.getByRole("button", { name: "提交测试报告至审核" }).click();
    await expect(page.getByText("报告已提交，等待运营审核")).toBeVisible();
    await page.evaluate(() => window.dsunitLabSocket?.close());
  } finally {
    await page.waitForTimeout(500);
    expect(consoleErrors, "browser console.error messages").toEqual([]);
    expect(pageErrors, "uncaught page errors").toEqual([]);
    expect(failedResponses, "HTTP responses with status >= 400").toEqual([]);
  }
});
