# DSUnit 项目开发与 Agent 协作规范

## 1. 项目结构与技术栈
- Monorepo（pnpm）：`apps/server`（Hono + OCPP 1.6J WS 网关 + 计费/工单 API）、`apps/web`（React + Vite）。
- 核心高频文件（改前优先直读，避免全库盲搜）：
  - 后端：`apps/server/src/gateway/ocpp-gateway.ts`、`apps/server/src/billing/commercial-bridge.ts`、`apps/server/src/api/work-orders.ts`、`apps/server/src/storage/types.ts`
  - 前端：`apps/web/src/pages/OpsConsole.tsx`、`apps/web/src/components/ExecutiveCharts.tsx`、`apps/web/src/pages/PartnerWorkspace.tsx`
  - 模拟器：`apps/server/src/simulator/meizhou-fleet-sim.ts`

## 2. 视觉与交互规范（不可破坏）
- 主题：**青花釉白 × 代尔夫特蓝**（画布 `#F6F8FC`、主色钴蓝 `#163A70`、细边框 `#DCE4F0`、金额与电量等数值使用等宽字体）。
- 导航精简：左侧栏不加多余分组标题（如「运营管理」「服务伙伴」），顶部面包屑不包含「控制台 /」层级。
- 运营总览（`/ops`）：
  - 不显示减碳/公益植树装饰卡片，不在状态徽章旁裸露显示 `orgId`。
  - KPI 必须包含真实聚合的 **当月电量** 与 **当月营收**。
  - 充电桩状态固定仅保留 **列表视图**（无图形视图切换）；`Faulted` 必须展示中文故障原因。
  - 列表操作仅保留：持久化「查看配置/桩贴」、**远程解锁**、**远程重启**、在充时的 **强制停止/强结退差**；禁止出现「转维修单」「直测 10 元」。
  - 订单与计费分账的充电会话必须展示持久化 **停充原因**（远程主动停止 / 强制停止 / 刷卡或本地停止 / 费用耗尽停止 / 异常停止）。

## 3. 角色权限与业务红线（前后端双重校验）
- **`admin`（平台总控）**：新建场站（自动生成顺序默认 ID、必选绑定场站管理员）、查看 H5 扫码测试入口（`/m/pay/:cpId?orgId=...`）、**统一负责工单派单**（记录 `partnerId`、`partnerName`、`dispatchedAt`）、审核桩企测试报告。
- **`operator`（场站运营商，`/ops`）**：
  - 登记新桩强制锁定当前场站，不提供跨场站下拉；每台桩保留持久化配置/桩贴入口，但**严禁渲染 H5 扫码测试入口**。
  - RFID 卡片维护同时支持充值与扣款调账，严禁扣成负余额，必须写备注与账变流水。
  - 工单仅可提报与查看状态/派单时间/服务商名称，**严禁自选服务商或调用派单接口**；新建工单桩号下拉默认选中 **「通用」**，与具体桩号互斥。
- **`partner`（安装/维修服务商，`/partner`）**：仅可访问「我的工单」，严禁展示或访问 `/lab` 与 `/ops`。
- **`vendor` / `lab`（桩企测试方，`/lab`）**：独立账号与角色，仅可访问协议测试台，严禁访问 `/partner` 与 `/ops`。

## 4. Agent 执行与成本控制硬规则（强制遵守）
1. 直接在当前工作区修改代码，**禁止新建 git worktree**，禁止修改仓库外文件。
2. 每次改完代码后，**只运行 `pnpm typecheck`** 验证类型正确即可停手汇报。
3. **严禁自主运行** `pnpm test:browser`、`pnpm test:e2e`、`docker compose` 或长时间后台服务（除非用户在当轮明确要求），避免陷入多轮报错重试死循环。
4. **严禁自动执行 `git push`**，提交与推送由人工核对 diff 后完成。
5. 汇报时只输出：修改文件列表、核心改动摘要、`pnpm typecheck` 结果。