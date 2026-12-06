export function renderOpsDashboardHtml(isPlatformAdmin = false): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>东山优能 · DSUnit 商业运营中控台</title>
<style>
  :root { --blue: #1B4D89; --blue-light: #EEF4FA; --bg: #F6F8FB; --card: #FFFFFF; --text: #1E293B; --muted: #64748B; --border: #E2E8F0; --green: #16A34A; --amber: #D97706; --red: #DC2626; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: var(--bg); color: var(--text); }
  header { background: var(--blue); color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
  .brand { font-size: 18px; font-weight: 700; letter-spacing: 0.5px; display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
  .badge { background: rgba(255,255,255,0.18); padding: 4px 10px; border-radius: 999px; font-size: 12px; }
  .org-select { background: rgba(255,255,255,0.16); color: #fff; border: 1px solid rgba(255,255,255,0.35); border-radius: 8px; padding: 5px 10px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .org-select option { color: #0F172A; background: #fff; }
  .nav-tabs { background: #fff; border-bottom: 1px solid var(--border); padding: 0 24px; display: flex; gap: 6px; overflow-x: auto; }
  .tab-btn { background: transparent; border: none; border-bottom: 3px solid transparent; padding: 12px 16px; font-size: 14px; font-weight: 600; color: var(--muted); cursor: pointer; white-space: nowrap; display: inline-flex; align-items: center; gap: 6px; }
  .tab-btn.active { color: var(--blue); border-bottom-color: var(--blue); }
  .tab-dot { background: var(--amber); color: #fff; font-size: 10px; font-weight: 700; padding: 1px 6px; border-radius: 999px; }
  main { max-width: 1280px; margin: 20px auto; padding: 0 20px 40px; }
  .hidden { display: none !important; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 16px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; box-shadow: 0 1px 2px rgba(0,0,0,0.03); margin-bottom: 16px; }
  .kpis .card { margin-bottom: 0; }
  .kpi-title { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
  .kpi-val { font-size: 24px; font-weight: 700; color: var(--blue); }
  .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1.35fr; gap: 16px; margin-bottom: 16px; }
  .grid-2 .card { margin-bottom: 0; }
  .grid-eq { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; margin-bottom: 16px; }
  .grid-eq .card { margin-bottom: 0; }
  h3 { margin: 0 0 12px; font-size: 15px; color: var(--blue); border-left: 3px solid var(--blue); padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  .btn { background: var(--blue); color: #fff; border: none; border-radius: 6px; padding: 7px 12px; font-size: 12px; cursor: pointer; font-weight: 600; text-decoration: none; display: inline-block; }
  .btn:hover { opacity: 0.9; }
  .btn-outline { background: var(--blue-light); color: var(--blue); }
  .btn-green { background: #07C160; color: #fff; }
  .btn-warn { background: var(--amber); color: #fff; }
  .btn-danger { background: var(--red); color: #fff; }
  .btn-sm { padding: 4px 8px; font-size: 11px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .pill-ok { background: #DCFCE7; color: #166534; }
  .pill-warn { background: #FEF3C7; color: #92400E; }
  .pill-err { background: #FEE2E2; color: #991B1B; }
  .pill-blue { background: var(--blue-light); color: var(--blue); }
  .pill-gray { background: #E2E8F0; color: #475569; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  input, select { border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 13px; }
  .muted { color: var(--muted); font-size: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }

  .alert-banner { background: #FEF2F2; border: 1.5px solid #FCA5A5; border-radius: 10px; padding: 12px 16px; margin-bottom: 16px; }
  .alert-title { color: #991B1B; font-weight: 800; font-size: 14px; margin-bottom: 8px; }

  .lb-bar-wrap { background: #E2E8F0; border-radius: 999px; height: 12px; overflow: hidden; margin: 10px 0 6px; }
  .lb-bar { height: 100%; background: var(--blue); transition: width 0.3s ease; }
  .lb-bar.throttled { background: var(--amber); }

  .brush-btn { border: 2px solid transparent; border-radius: 8px; padding: 6px 12px; font-size: 12px; font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .brush-btn.active { border-color: #0F172A; box-shadow: 0 0 0 2px rgba(27,77,137,0.2); }
  .p-valley { background: #DCFCE7; color: #166534; }
  .p-flat { background: #DBEAFE; color: #1E40AF; }
  .p-peak { background: #FEF3C7; color: #92400E; }
  .p-super_peak { background: #FEE2E2; color: #991B1B; }
  .slot-grid { display: grid; grid-template-columns: repeat(12, 1fr); gap: 6px; user-select: none; margin-top: 12px; }
  .slot-cell { border-radius: 6px; padding: 6px 4px; text-align: center; cursor: pointer; border: 1px solid rgba(0,0,0,0.08); transition: transform 0.08s; }
  .slot-cell:hover { transform: scale(1.04); }
  .slot-time { font-size: 11px; font-weight: 700; }
  .slot-price { font-size: 10px; opacity: 0.85; margin-top: 2px; }
  .form-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 12px; }
  .field { margin-bottom: 10px; }
  .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; font-weight: 600; }
  .field input, .field select { width: 100%; }

  .mode-group { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 4px; }
  .mode-opt { border: 1.5px solid var(--border); border-radius: 8px; padding: 8px 10px; cursor: pointer; background: #fff; text-align: left; }
  .mode-opt.active { border-color: var(--blue); background: var(--blue-light); }
  .mode-opt-title { font-size: 13px; font-weight: 700; color: var(--text); }
  .mode-opt.active .mode-opt-title { color: var(--blue); }
  .mode-opt-desc { font-size: 11px; color: var(--muted); margin-top: 2px; line-height: 1.4; }

  .fin-row { display: flex; justify-content: space-between; padding: 9px 0; border-bottom: 1px dashed var(--border); font-size: 14px; }
  .fin-row:last-child { border-bottom: none; }

  .modal-mask { position: fixed; inset: 0; background: rgba(15,23,42,0.55); display: flex; align-items: center; justify-content: center; z-index: 100; padding: 16px; }
  .modal-card { background: #fff; border-radius: 14px; padding: 22px; width: 100%; max-width: 440px; box-shadow: 0 12px 32px rgba(0,0,0,0.22); }
  .modal-title { font-size: 16px; font-weight: 800; color: var(--blue); margin-bottom: 14px; }
  .qr-img { width: 200px; height: 200px; margin: 12px auto; border: 1px solid var(--border); border-radius: 8px; padding: 6px; background: #fff; display: block; }
  .code-box { background: #0F172A; color: #E2E8F0; border-radius: 8px; padding: 10px 12px; font-size: 12px; word-break: break-all; margin: 6px 0 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }

  @media print {
    header, .nav-tabs, .no-print { display: none !important; }
    body { background: #fff; }
    .card { box-shadow: none; border: 1px solid #CBD5E1; break-inside: avoid; }
  }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span>⚡ 东山优能 · DSUnit 运营中控台</span>
    <select id="orgSelector" class="org-select hidden" onchange="onOrgChange()"></select>
    <button id="btnNewOrg" class="btn btn-sm hidden" style="background:rgba(255,255,255,0.22);" onclick="openNewOrgModal()">+ 新建场站</button>
    <span id="lockedOrgBadge" class="badge hidden"></span>
  </div>
  <div class="row">
    <span id="slotBadge" class="badge">当前时段加载中...</span>
    <span id="userBadge" class="badge">加载账号中...</span>
    <a href="/" style="color:#fff;font-size:12px;text-decoration:underline;">抓包沙盒</a>
    <button class="btn btn-sm" style="background:rgba(255,255,255,0.2);" onclick="logout()">退出登录</button>
  </div>
</header>

<div class="nav-tabs">
  <button id="tabBtnOps" class="tab-btn active" onclick="switchTab('ops')">运营中控</button>
  <button id="tabBtnManage" class="tab-btn" onclick="switchTab('manage')">设备与卡片管理 <span id="manageBadge" class="tab-dot hidden">0</span></button>
  <button id="tabBtnReports" class="tab-btn" onclick="switchTab('reports')">员工报表 & 利润分账</button>
  <button id="tabBtnTariff" class="tab-btn" onclick="switchTab('tariff')">费用与费率设置</button>
</div>

<main>
  <!-- ==================== TAB 1: 运营中控 ==================== -->
  <div id="viewOps">
    <div id="faultBanner" class="alert-banner hidden">
      <div class="alert-title">🚨 检测到充电桩硬件故障告警（模拟器按 f 键触发，支持 5 秒远程急救恢复）</div>
      <div id="faultList"></div>
    </div>

    <div class="kpis">
      <div class="card">
        <div class="kpi-title">在线 / 已登记充电桩</div>
        <div id="kpiOnline" class="kpi-val">0 / 0</div>
        <div id="kpiLoadSub" class="kpi-sub">实时负荷 0.0 / 35 kW</div>
      </div>
      <div class="card">
        <div class="kpi-title">累计实测电量</div>
        <div id="kpiKwh" class="kpi-val">0.00 kWh</div>
        <div id="kpiOrgSub" class="kpi-sub">租户: default-org</div>
      </div>
      <div class="card">
        <div class="kpi-title">B2B 月度应收 (保底模型)</div>
        <div id="kpiB2b" class="kpi-val">¥500.00</div>
        <div id="kpiB2bSub" class="kpi-sub">未达阈值，触发保底</div>
      </div>
      <div class="card">
        <div class="kpi-title">微信预付 / 退款笔数</div>
        <div id="kpiOrders" class="kpi-val">0 / 0</div>
        <div id="kpiBufferSub" class="kpi-sub">3.00 元安全垫自动停机已启用</div>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <div class="row" style="justify-content:space-between;margin-bottom:12px;">
          <h3 style="margin:0;">在线桩实时监控 & 远程急救</h3>
          <button class="btn btn-outline btn-sm" onclick="switchTab('manage')">${isPlatformAdmin ? "去登记新桩 / 调负荷" : "设备管理 / 调整负载"} →</button>
        </div>
        <div id="chargerList" class="muted">等待充电桩上线...</div>
      </div>

      <div class="card">
        <h3>微信 JSAPI 订单状态机 & 原路退款流水</h3>
        <table>
          <thead><tr><th>商户单号 / 费率</th><th>状态</th><th>预付 / 实消(电+服)</th><th>退差</th><th>操作</th></tr></thead>
          <tbody id="orderRows"><tr><td colspan="5" class="muted">暂无扫码预付订单</td></tr></tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:12px;">
        <h3 style="margin:0;">充电会话明细（含 RFID 员工刷卡 / 微信扫码）</h3>
        <a id="csvExportLink" href="/api/sessions/export.csv?orgId=default-org" class="btn btn-outline btn-sm">导出全量会话 CSV</a>
      </div>
      <table>
        <thead><tr><th>会话ID</th><th>充电桩</th><th>来源 / 卡号</th><th>充电电量</th><th>开始 / 结束时间</th><th>状态</th></tr></thead>
        <tbody id="sessionRows"><tr><td colspan="6" class="muted">暂无充电会话</td></tr></tbody>
      </table>
    </div>
  </div>

  <!-- ==================== TAB 2: 设备与卡片管理 ==================== -->
  <div id="viewManage" class="hidden">
    <div class="card">
      <div class="row" style="justify-content:space-between;">
        <div class="row">
          <h3 style="margin:0;">场站动态负载均衡（防变压器跳闸 · SetChargingProfile）</h3>
          <span id="lbStatusPill" class="pill pill-ok">功率充裕：满速 32A</span>
        </div>
        <div class="row">
          <label class="muted">配电红线上限(kW):</label>
          <input id="lbMaxKw" type="number" min="1.5" max="200" step="0.5" value="35" style="width:78px;" />
          <label class="muted" style="display:flex;align-items:center;gap:4px;cursor:pointer;">
            <input id="lbEnabled" type="checkbox" checked /> 启用自动防跳闸
          </label>
          <button class="btn btn-sm" onclick="applyLoadBalance()">保存并立即重算</button>
        </div>
      </div>
      <div class="lb-bar-wrap"><div id="lbBar" class="lb-bar" style="width:0%;"></div></div>
      <div class="row" style="justify-content:space-between;">
        <span id="lbSummary" class="muted">当前在充 0 台 · 实时总功率 0.0 kW / 配电红线 35 kW</span>
        <span class="muted">最低支持 <strong>1.5 kW (6A)</strong>：单桩测限流可设 <strong>3 kW</strong>，4 桩并充可设 <strong>21 kW</strong></span>
      </div>
    </div>

    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:12px;">
        <h3 style="margin:0;">${isPlatformAdmin ? "充电桩登记与入网台账" : "场站充电桩台账"}</h3>
        ${isPlatformAdmin ? '<button class="btn btn-sm" onclick="openRegChargerModal()">+ 平台设备入网登记</button>' : ""}
      </div>
      <table>
        <thead>
          <tr><th>桩号 / SN</th><th>安装车位</th><th>型号 / 额定功率</th><th>入网状态</th><th>操作</th></tr>
        </thead>
        <tbody id="managedChargerRows"><tr><td colspan="5" class="muted">暂无已登记或在线充电桩</td></tr></tbody>
      </table>
    </div>

    <div class="grid-eq">
      <div class="card">
        <h3>未识别刷桩记录（一键认领入库）</h3>
        <div class="muted" style="margin-bottom:10px;">员工用现有门禁卡/手机空白卡在桩上贴一下（模拟器按 <span class="mono">u</span> 键），此处自动出现待认领卡号：</div>
        <div id="swipeList" class="muted">暂无未识别刷卡</div>
      </div>

      <div class="card">
        <h3>RFID 员工卡管理（免费卡槽 · 支持储值/补贴额度与免费统付）</h3>
        <div class="row" style="margin-bottom:10px;">
          <input id="rfidInput" placeholder="卡号(十进制或Hex)" style="width:140px;" />
          <input id="rfidLabel" placeholder="姓名/备注" style="width:110px;" />
          <select id="rfidMode" onchange="toggleInitBalanceInput()" style="width:136px;">
            <option value="postpaid">免费/月结统付</option>
            <option value="prepaid">储值/补贴限额</option>
          </select>
          <input id="rfidInitYuan" class="hidden" type="number" min="0" step="10" value="100" placeholder="初始元" style="width:82px;" title="初始额度/余额(元)" />
          <button class="btn" onclick="addRfid()">登记卡</button>
        </div>
        <div id="rfidVariantHint" class="muted" style="margin-bottom:8px;"></div>
        <table>
          <thead><tr><th>卡号</th><th>备注 / 模式</th><th>可用余额/额度</th><th>操作</th></tr></thead>
          <tbody id="tagRows"><tr><td colspan="4" class="muted">暂无已登记卡片</td></tr></tbody>
        </table>
      </div>
    </div>
  </div>

  <!-- ==================== TAB 3: 员工报表 & 利润分账 ==================== -->
  <div id="viewReports" class="hidden">
    <div class="row no-print" style="justify-content:space-between;margin-bottom:14px;">
      <div>
        <strong style="font-size:16px;color:var(--blue);" id="reportSiteTitle">场站月度财务与员工用电报表</strong>
        <span class="muted" style="margin-left:8px;">支持直接打印盖章对账或导出 Excel/CSV</span>
      </div>
      <div class="row">
        <a id="empCsvLink" href="/api/ops/reports/employees.csv?orgId=default-org" class="btn btn-outline">导出员工用电 CSV</a>
        <button class="btn" onclick="window.print()">打印月度对账单</button>
      </div>
    </div>

    <div class="grid-eq">
      <div class="card">
        <h3>B2C 扫码月度利润分账单（含微信通道费）</h3>
        <div id="financeB2cBox" class="muted">加载中...</div>
      </div>

      <div class="card">
        <h3 id="b2bCardTitle">B2B 全场打包月度保底结算单</h3>
        <div class="row no-print" style="margin-bottom:10px;background:var(--blue-light);padding:8px 10px;border-radius:8px;">
          <label class="muted">测算桩数:</label>
          <input id="siteChargers" type="number" value="10" min="1" max="100" style="width:66px;" onchange="refresh();loadReports();" />
          <label class="muted">叠加模拟历史电量(度):</label>
          <input id="extraKwh" type="number" value="0" min="0" step="500" style="width:92px;" onchange="refresh();loadReports();" />
        </div>
        <div id="financeB2bBox" class="muted">加载中...</div>
      </div>
    </div>

    <div class="card">
      <h3>单位员工 RFID 分卡用电与额度汇总</h3>
      <table>
        <thead>
          <tr><th>员工卡号</th><th>姓名 / 模式</th><th>本月充值</th><th>本月实扣</th><th>当前余额</th><th>累计电量</th><th>最近充电</th></tr>
        </thead>
        <tbody id="empReportRows"><tr><td colspan="7" class="muted">暂无员工刷卡记录</td></tr></tbody>
      </table>
    </div>
  </div>

  <!-- ==================== TAB 4: 费用与费率设置 ==================== -->
  <div id="viewTariff" class="hidden">
    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:12px;">
        <div class="row">
          <h3 style="margin:0;">48 时段动态计费模板（当前租户独立隔离）</h3>
          <span id="tariffVerPill" class="pill pill-blue">v1</span>
        </div>
        <div class="row">
          <button class="btn btn-outline" onclick="applyPreset('meizhou_b2c')">预设: 梅州工商业(B2C 0.20)</button>
          <button class="btn btn-outline" onclick="applyPreset('meizhou_b2b')">预设: 梅州单位(B2B 0.15)</button>
          <button class="btn btn-outline" onclick="applyPreset('flat_single')">预设: 全天一口价(1.00元)</button>
          <button class="btn" onclick="saveTariffConfig()">保存并发布新版本</button>
        </div>
      </div>

      <div class="row" style="margin-bottom:12px;">
        <label class="muted">模板名称:</label>
        <input id="cfgName" style="width:280px;" />
        <span id="saveMsg" class="muted"></span>
      </div>

      <table>
        <thead>
          <tr><th>时段类型</th><th>基础电费 (元/度)</th><th>充电服务费 (元/度)</th><th>合计单价 (元/度)</th><th>已分配时段数</th></tr>
        </thead>
        <tbody>
          <tr>
            <td><span class="pill p-valley">低谷 Valley</span></td>
            <td><input id="p_valley_elec" type="number" step="0.001" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td><input id="p_valley_svc" type="number" step="0.01" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td id="p_valley_sum" class="mono">0.000</td>
            <td id="p_valley_cnt" class="muted">0 格</td>
          </tr>
          <tr>
            <td><span class="pill p-flat">平段 Flat</span></td>
            <td><input id="p_flat_elec" type="number" step="0.001" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td><input id="p_flat_svc" type="number" step="0.01" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td id="p_flat_sum" class="mono">0.000</td>
            <td id="p_flat_cnt" class="muted">0 格</td>
          </tr>
          <tr>
            <td><span class="pill p-peak">高峰 Peak</span></td>
            <td><input id="p_peak_elec" type="number" step="0.001" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td><input id="p_peak_svc" type="number" step="0.01" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td id="p_peak_sum" class="mono">0.000</td>
            <td id="p_peak_cnt" class="muted">0 格</td>
          </tr>
          <tr>
            <td><span class="pill p-super_peak">尖峰 Super Peak</span></td>
            <td><input id="p_super_peak_elec" type="number" step="0.001" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td><input id="p_super_peak_svc" type="number" step="0.01" min="0" style="width:110px;" oninput="syncPeriodPrices()" /></td>
            <td id="p_super_peak_sum" class="mono">0.000</td>
            <td id="p_super_peak_cnt" class="muted">0 格</td>
          </tr>
        </tbody>
      </table>

      <div style="margin-top:16px;padding-top:14px;border-top:1px solid var(--border);">
        <div class="row" style="justify-content:space-between;">
          <div class="row">
            <strong style="font-size:13px;">选择时段画笔（点击或拖动下方 48 个半小时格子涂色）：</strong>
            <button id="brush_valley" class="brush-btn p-valley active" onclick="selectBrush('valley')">低谷</button>
            <button id="brush_flat" class="brush-btn p-flat" onclick="selectBrush('flat')">平段</button>
            <button id="brush_peak" class="brush-btn p-peak" onclick="selectBrush('peak')">高峰</button>
            <button id="brush_super_peak" class="brush-btn p-super_peak" onclick="selectBrush('super_peak')">尖峰</button>
          </div>
          <span class="muted">共 48 格 × 30 分钟 = 24 小时</span>
        </div>
        <div id="slotGrid" class="slot-grid"></div>
      </div>
    </div>

    <div class="grid-eq">
      <div class="card">
        <h3>微信预付风控 & 分账参数</h3>
        <div class="form-grid">
          <div class="field"><label>防欠费自动停机安全垫 (元)</label><input id="cfgSafetyYuan" type="number" step="0.5" min="0" /></div>
          <div class="field"><label>场地甲方服务费分成比例 (%)</label><input id="cfgHostSharePct" type="number" step="5" min="0" max="100" /></div>
          <div class="field"><label>微信支付通道费率 (%)</label><input id="cfgWxFeePct" type="number" step="0.1" min="0" max="5" /></div>
          <div class="field"><label>单次固定启动费 (元)</label><input id="cfgFlatFeeYuan" type="number" step="0.1" min="0" /></div>
        </div>
      </div>

      <div class="card">
        <h3>B2B 全场打包月度保底参数</h3>
        <div class="form-grid">
          <div class="field"><label>单桩月保底服务费 (元/桩/月)</label><input id="cfgMinPerChargerYuan" type="number" step="5" min="0" oninput="updateB2bPreview()" /></div>
          <div class="field"><label>超额按度实结单价 (元/度)</label><input id="cfgB2bRateYuan" type="number" step="0.01" min="0.01" oninput="updateB2bPreview()" /></div>
        </div>
        <div id="b2bRuleHint" style="margin-top:14px;background:var(--blue-light);padding:12px;border-radius:8px;font-size:13px;line-height:1.7;"></div>
      </div>
    </div>
  </div>
</main>

<!-- 弹窗 1: 新建场站 -->
<div id="newOrgModal" class="modal-mask hidden" onclick="closeModal('newOrgModal')">
  <div class="modal-card" onclick="event.stopPropagation()">
    <div class="modal-title">🏢 新建商业场站（租户）</div>
    <div class="field"><label>场站名称（如：梅州经开区工业园）</label><input id="newOrgName" placeholder="梅州某园区停车场" /></div>
    <div class="field"><label>场站唯一标识 orgId（英文/数字/短横线）</label><input id="newOrgId" placeholder="meizhou-park-01" /></div>
    <div class="field">
      <label>默认计费模式</label>
      <select id="newOrgMode">
        <option value="b2b">B2B 单位/园区全托管（默认服务费 0.15 元/度）</option>
        <option value="b2c">B2C 酒店/公共扫码自营（默认服务费 0.20 元/度）</option>
      </select>
    </div>
    <div class="form-grid">
      <div class="field"><label>甲方登录账号（选填）</label><input id="newOrgUser" placeholder="park_mz" /></div>
      <div class="field"><label>初始登录密码</label><input id="newOrgPass" value="123456" /></div>
    </div>
    <div class="row" style="justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-outline" onclick="closeModal('newOrgModal')">取消</button>
      <button class="btn" onclick="submitNewOrg()">确认创建并切换</button>
    </div>
  </div>
</div>

${isPlatformAdmin ? `<!-- 弹窗 2: 登记新桩 -->
<div id="regChargerModal" class="modal-mask hidden" onclick="closeModal('regChargerModal')">
  <div class="modal-card" onclick="event.stopPropagation()">
    <div class="modal-title">🔌 登记新充电桩到当前场站</div>
    <div class="muted" style="margin-bottom:12px;">提前建档并生成电工 OCPP 入网配置单与桩贴二维码，设备通电联网后自动激活上线。</div>
    <div class="field"><label>桩号 / 设备 SN 码（如：MZ-PARK-01）</label><input id="regCpId" placeholder="MEIZHOU-AC-11" /></div>
    <div class="field"><label>安装车位备注（如：B1层 08号车位）</label><input id="regSpot" placeholder="1号车棚 · 08车位" /></div>
    <div class="form-grid">
      <div class="field"><label>设备型号</label><input id="regModel" value="DS-AC7K-3C" /></div>
      <div class="field"><label>额定功率 (kW)</label><input id="regKw" type="number" step="0.5" value="7" /></div>
    </div>
    ` : ""}
    <div class="row" style="justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-outline" onclick="closeModal('regChargerModal')">取消</button>
      <button class="btn" onclick="submitRegCharger()">确认登记并生成配置单</button>
    </div>
  </div>
</div>

<!-- 弹窗 3: 电工入网配置单 -->
<div id="provisionModal" class="modal-mask hidden" onclick="closeModal('provisionModal')">
  <div class="modal-card" style="max-width:520px;" onclick="event.stopPropagation()">
    <div class="modal-title">🛠️ 现场电工 OCPP 1.6J 入网配置单</div>
    <div id="provMeta" class="muted" style="margin-bottom:10px;"></div>
    <div class="muted"><strong>1. 充电桩后台 WSS 接入地址（填进桩企配网 App）：</strong></div>
    <div id="provWsUrl" class="code-box"></div>
    <div class="muted"><strong>2. Basic Auth 接入密钥（设备鉴权密码）：</strong></div>
    <div id="provSecret" class="code-box"></div>
    <div class="muted"><strong>3. 本地模拟器一键入网验证命令（复制去新终端运行）：</strong></div>
    <div id="provSimCmd" class="code-box"></div>
    <div class="row" style="justify-content:flex-end;margin-top:10px;">
      <button class="btn btn-outline" onclick="copyText('provSimCmd')">复制模拟入网命令</button>
      <button class="btn btn-green" onclick="copyText('provWsUrl')">复制 WSS 地址</button>
      <button class="btn" onclick="closeModal('provisionModal')">关闭</button>
    </div>
  </div>
</div>

<!-- 弹窗 4: 扫码二维码 & 桩贴打印 -->
<div id="qrModal" class="modal-mask hidden" onclick="closeModal('qrModal')">
  <div class="modal-card" style="text-align:center;" onclick="event.stopPropagation()">
    <div style="font-size:16px;font-weight:800;color:var(--blue);">⚡ 东山优能 · 扫码充电桩贴</div>
    <div id="qrCpTitle" class="muted" style="margin-top:4px;"></div>
    <img id="qrImg" class="qr-img" alt="扫码充电二维码" />
    <div id="qrSpotDesc" style="font-weight:700;font-size:13px;color:var(--text);margin-bottom:12px;"></div>
    <div class="row" style="justify-content:center;">
      <button class="btn" onclick="printQrSticker()">🖨️ 打印防水桩贴</button>
      <a id="qrDirectLink" href="#" target="_blank" class="btn btn-green">打开 H5</a>
      <button class="btn btn-outline" onclick="closeModal('qrModal')">关闭</button>
    </div>
  </div>
</div>

<!-- 弹窗 5: 未识别刷卡一键认领 -->
<div id="claimModal" class="modal-mask hidden" onclick="closeModal('claimModal')">
  <div class="modal-card" onclick="event.stopPropagation()">
    <div class="modal-title">🏷️ 认领新刷 RFID 卡入库</div>
    <div id="claimTagMeta" class="muted" style="margin-bottom:12px;"></div>
    <div class="field"><label>员工姓名 / 车辆备注</label><input id="claimLabel" placeholder="如：张三-门禁卡" /></div>
    <div class="field">
      <label>卡片计费模式</label>
      <div class="mode-group">
        <button type="button" id="claimOpt_postpaid" class="mode-opt active" onclick="pickClaimMode('postpaid')">
          <div class="mode-opt-title">免费 / 月结统付</div>
          <div class="mode-opt-desc">不扣个人余额，适合单位福利或对公月结</div>
        </button>
        <button type="button" id="claimOpt_prepaid" class="mode-opt" onclick="pickClaimMode('prepaid')">
          <div class="mode-opt-title">储值 / 补贴限额</div>
          <div class="mode-opt-desc">按实测费用扣减额度，触及安全垫自动停机</div>
        </button>
      </div>
    </div>
    <div id="claimInitField" class="field hidden">
      <label>初始发放额度 / 余额（元）</label>
      <input id="claimInitYuan" type="number" min="0" step="10" value="100" />
    </div>
    <div class="row" style="justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-outline" onclick="closeModal('claimModal')">取消</button>
      <button class="btn" onclick="submitClaimCard()">确认认领入库</button>
    </div>
  </div>
</div>

<!-- 弹窗 6: 已有卡片模式切换 / 充值扣减 -->
<div id="editCardModal" class="modal-mask hidden" onclick="closeModal('editCardModal')">
  <div class="modal-card" onclick="event.stopPropagation()">
    <div class="modal-title">💳 卡片模式与额度设置</div>
    <div id="editCardMeta" class="muted" style="margin-bottom:12px;"></div>
    <div class="field">
      <label>卡片类型（可随时切换）</label>
      <div class="mode-group">
        <button type="button" id="editOpt_postpaid" class="mode-opt" onclick="pickEditMode('postpaid')">
          <div class="mode-opt-title">免费 / 月结统付</div>
          <div class="mode-opt-desc">不扣个人余额，走单位福利/月结</div>
        </button>
        <button type="button" id="editOpt_prepaid" class="mode-opt" onclick="pickEditMode('prepaid')">
          <div class="mode-opt-title">储值 / 补贴限额</div>
          <div class="mode-opt-desc">刷卡充电实时扣减可用余额</div>
        </button>
      </div>
    </div>
    <div id="editAdjustBox">
      <div class="field">
        <label>本次调整金额（元，正数充值/发额度，负数扣减，不调填 0）</label>
        <input id="editDeltaYuan" type="number" step="1" value="0" />
      </div>
      <div class="field">
        <label>调整说明（选填）</label>
        <input id="editRemark" placeholder="如：切换为补贴限额并充 100 元" />
      </div>
    </div>
    <div class="row" style="justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-outline" onclick="closeModal('editCardModal')">取消</button>
      <button class="btn" onclick="submitEditCard()">保存更改</button>
    </div>
  </div>
</div>

<!-- 弹窗 7: RFID 账变流水 -->
<div id="ledgerModal" class="modal-mask hidden" onclick="closeModal('ledgerModal')">
  <div class="modal-card" style="max-width:560px;" onclick="event.stopPropagation()">
    <div class="modal-title" id="ledgerTitle">📒 卡片账变流水明细</div>
    <div style="max-height:320px;overflow-y:auto;">
      <table>
        <thead><tr><th>时间</th><th>类型</th><th>变动</th><th>变动后余额</th><th>备注</th></tr></thead>
        <tbody id="ledgerRows"></tbody>
      </table>
    </div>
    <div class="row" style="justify-content:flex-end;margin-top:14px;">
      <button class="btn btn-outline" onclick="closeModal('ledgerModal')">关闭</button>
    </div>
  </div>
</div>

<script>
  const fen = (v) => "¥" + (Number(v || 0) / 100).toFixed(2);
  const periodName = { valley: "低谷", flat: "平段", peak: "高峰", super_peak: "尖峰" };
  const periods = ["valley", "flat", "peak", "super_peak"];

  let currentOrgId = "default-org";
  let currentSiteName = "";
  let currentTab = "ops";
  let activeBrush = "valley";
  let isMouseDown = false;
  let editorSlots = [];
  let editorLoadedOrg = null;
  let lbInputsInitialized = false;
  let latestChargersMap = {};
  let latestTagsMap = {};
  let currentQrMeta = null;
  let claimingRawTag = null;
  let claimSelectedMode = "postpaid";
  let editingTagId = null;
  let editSelectedMode = "postpaid";

  document.addEventListener("mouseup", () => { isMouseDown = false; });

  function closeModal(id) {
    document.getElementById(id).classList.add("hidden");
  }

  function toggleInitBalanceInput() {
    const mode = document.getElementById("rfidMode").value;
    document.getElementById("rfidInitYuan").classList.toggle("hidden", mode !== "prepaid");
  }

  function pickClaimMode(mode) {
    claimSelectedMode = mode === "prepaid" ? "prepaid" : "postpaid";
    document.getElementById("claimOpt_postpaid").classList.toggle("active", claimSelectedMode === "postpaid");
    document.getElementById("claimOpt_prepaid").classList.toggle("active", claimSelectedMode === "prepaid");
    document.getElementById("claimInitField").classList.toggle("hidden", claimSelectedMode !== "prepaid");
  }

  function openClaimModal(rawTag) {
    claimingRawTag = rawTag;
    document.getElementById("claimTagMeta").textContent = "待认领卡号：" + rawTag + "（所属场站：" + currentSiteName + "）";
    document.getElementById("claimLabel").value = "员工-" + rawTag.slice(-4);
    document.getElementById("claimInitYuan").value = "100";
    pickClaimMode("postpaid");
    document.getElementById("claimModal").classList.remove("hidden");
  }

  async function submitClaimCard() {
    if (!claimingRawTag) return;
    const label = document.getElementById("claimLabel").value.trim();
    const initialBalanceYuan = claimSelectedMode === "prepaid"
      ? (Number(document.getElementById("claimInitYuan").value) || 0)
      : 0;
    const res = await fetch("/api/ops/rfid/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        organizationId: currentOrgId,
        rawTag: claimingRawTag,
        label,
        billingMode: claimSelectedMode,
        initialBalanceYuan
      })
    });
    const data = await res.json();
    if (!data.ok) {
      alert("认领失败：" + data.error);
      return;
    }
    closeModal("claimModal");
    claimingRawTag = null;
    refresh();
  }

  function pickEditMode(mode) {
    editSelectedMode = mode === "prepaid" ? "prepaid" : "postpaid";
    document.getElementById("editOpt_postpaid").classList.toggle("active", editSelectedMode === "postpaid");
    document.getElementById("editOpt_prepaid").classList.toggle("active", editSelectedMode === "prepaid");
    document.getElementById("editAdjustBox").classList.toggle("hidden", editSelectedMode !== "prepaid");
  }

  function openEditCardModal(tagId) {
    const t = latestTagsMap[tagId];
    if (!t) return;
    editingTagId = tagId;
    const curMode = (t.billingMode ?? "postpaid") === "prepaid" ? "prepaid" : "postpaid";
    document.getElementById("editCardMeta").textContent =
      "卡号：" + tagId + " · " + t.label + " · 当前可用余额：" + fen(t.balanceFen);
    document.getElementById("editDeltaYuan").value = "0";
    document.getElementById("editRemark").value = "";
    pickEditMode(curMode);
    document.getElementById("editCardModal").classList.remove("hidden");
  }

  async function submitEditCard() {
    if (!editingTagId) return;
    const t = latestTagsMap[editingTagId];
    const prevMode = (t?.billingMode ?? "postpaid") === "prepaid" ? "prepaid" : "postpaid";
    const deltaYuan = editSelectedMode === "prepaid" ? (Number(document.getElementById("editDeltaYuan").value) || 0) : 0;
    const customRemark = document.getElementById("editRemark").value.trim();

    if (editSelectedMode === "postpaid") {
      const res = await fetch("/api/ops/rfid/add", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          organizationId: currentOrgId,
          rawTag: editingTagId,
          label: t?.label || editingTagId,
          billingMode: "postpaid",
          initialBalanceYuan: 0
        })
      });
      const data = await res.json();
      if (!data.ok) { alert("保存失败：" + data.error); return; }
    } else {
      if (prevMode !== "prepaid" || deltaYuan !== 0) {
        const defaultRemark = prevMode !== "prepaid"
          ? (deltaYuan !== 0 ? "切换为储值/补贴限额并调额" : "切换为储值/补贴限额模式")
          : (deltaYuan > 0 ? "后台充值/发放补贴" : "后台余额冲减");
        const res = await fetch("/api/ops/rfid/topup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            organizationId: currentOrgId,
            tagId: editingTagId,
            deltaYuan,
            remark: customRemark || defaultRemark
          })
        });
        const data = await res.json();
        if (!data.ok) { alert("保存失败：" + data.error); return; }
      }
    }

    closeModal("editCardModal");
    editingTagId = null;
    refresh();
  }

  async function openLedgerModal(tagId) {
    document.getElementById("ledgerTitle").textContent = "📒 卡片账变流水 · " + tagId;
    document.getElementById("ledgerRows").innerHTML = '<tr><td colspan="5" class="muted">加载中...</td></tr>';
    document.getElementById("ledgerModal").classList.remove("hidden");

    const res = await fetch("/api/ops/rfid/ledger?orgId=" + encodeURIComponent(currentOrgId) + "&tagId=" + encodeURIComponent(tagId));
    const data = await res.json();
    const entries = data.entries || [];
    if (!entries.length) {
      document.getElementById("ledgerRows").innerHTML = '<tr><td colspan="5" class="muted">暂无账变流水记录</td></tr>';
      return;
    }
    document.getElementById("ledgerRows").innerHTML = entries.map(e => {
      const sign = e.deltaFen >= 0 ? "+" : "";
      const color = e.deltaFen >= 0 ? "color:var(--green);" : "color:var(--red);";
      const typePill = e.type === "TOPUP"
        ? '<span class="pill pill-ok">充值/补贴</span>'
        : (e.type === "CONSUME" ? '<span class="pill pill-blue">充电扣费</span>' : '<span class="pill pill-warn">冲减</span>');
      return '<tr>' +
        '<td class="muted">' + new Date(e.createdAt).toLocaleString() + '</td>' +
        '<td>' + typePill + '</td>' +
        '<td class="mono" style="font-weight:700;' + color + '">' + sign + fen(e.deltaFen) + '</td>' +
        '<td class="mono"><strong>' + fen(e.balanceAfterFen) + '</strong></td>' +
        '<td class="muted">' + e.remark + '</td>' +
      '</tr>';
    }).join("");
  }

  function copyText(elId) {
    const txt = document.getElementById(elId).textContent;
    if (navigator.clipboard) {
      navigator.clipboard.writeText(txt).then(() => alert("已复制到剪贴板"));
    } else {
      prompt("请手动复制：", txt);
    }
  }

  function openNewOrgModal() {
    document.getElementById("newOrgName").value = "";
    document.getElementById("newOrgId").value = "";
    document.getElementById("newOrgUser").value = "";
    document.getElementById("newOrgPass").value = "123456";
    document.getElementById("newOrgModal").classList.remove("hidden");
  }

  async function submitNewOrg() {
    const name = document.getElementById("newOrgName").value.trim();
    const orgId = document.getElementById("newOrgId").value.trim();
    const billingMode = document.getElementById("newOrgMode").value;
    const adminUsername = document.getElementById("newOrgUser").value.trim();
    const adminPassword = document.getElementById("newOrgPass").value.trim();

    const res = await fetch("/api/ops/orgs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId, name, billingMode, adminUsername, adminPassword })
    });
    const data = await res.json();
    if (!data.ok) {
      alert("创建失败：" + data.error);
      return;
    }
    closeModal("newOrgModal");
    currentOrgId = data.org.id;
    editorLoadedOrg = null;
    lbInputsInitialized = false;
    if (data.createdAccount) {
      alert("场站创建成功！已同步开通甲方账号：\\n账号: " + data.createdAccount.username + "\\n密码: " + data.createdAccount.password);
    }
    refresh();
  }

  function openRegChargerModal() {
    document.getElementById("regCpId").value = "";
    document.getElementById("regSpot").value = "";
    document.getElementById("regModel").value = "DS-AC7K-3C";
    document.getElementById("regKw").value = "7";
    document.getElementById("regChargerModal").classList.remove("hidden");
  }

  async function submitRegCharger() {
    const chargePointId = document.getElementById("regCpId").value.trim();
    const spotLabel = document.getElementById("regSpot").value.trim();
    const model = document.getElementById("regModel").value.trim();
    const ratedKw = Number(document.getElementById("regKw").value) || 7;

    const res = await fetch("/api/ops/chargers/register", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: currentOrgId, chargePointId, spotLabel, model, ratedKw })
    });
    const data = await res.json();
    if (!data.ok) {
      alert("登记失败：" + data.error);
      return;
    }
    closeModal("regChargerModal");
    await refresh();
    openProvisionModal(data.charger.chargePointId);
  }

  async function deletePendingCharger(cpId) {
    if (!confirm("确认移除待入网充电桩 " + cpId + " 的预登记记录？")) return;
    await fetch("/api/ops/chargers/delete", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: currentOrgId, chargePointId: cpId })
    });
    refresh();
  }

  function openProvisionModal(cpId) {
    const cp = latestChargersMap[cpId];
    if (!cp) return;
    const wsProto = window.location.protocol === "https:" ? "wss:" : "ws:";
    const wsUrl = wsProto + "//" + window.location.host + "/ocpp/1.6/" + encodeURIComponent(currentOrgId) + "/" + encodeURIComponent(cp.chargePointId);
    const simCmd = "OCPP_URL=ws://localhost:3000/ocpp/1.6/" + currentOrgId + "/" + cp.chargePointId + " npx tsx apps/server/src/simulator/meizhou-fleet-sim.ts";

    document.getElementById("provMeta").textContent =
      "场站：" + currentSiteName + " | 桩号：" + cp.chargePointId + " | 车位：" + cp.spotLabel + " (" + cp.model + " · " + cp.ratedKw + "kW)";
    document.getElementById("provWsUrl").textContent = wsUrl;
    document.getElementById("provSecret").textContent = cp.accessSecret || "dev-open-mode";
    document.getElementById("provSimCmd").textContent = simCmd;
    document.getElementById("provisionModal").classList.remove("hidden");
  }

  function openQrModal(cpId) {
    const cp = latestChargersMap[cpId];
    const payUrl = window.location.origin + "/m/pay/" + encodeURIComponent(cpId) + "?orgId=" + encodeURIComponent(currentOrgId);
    const qrSrc = "https://api.qrserver.com/v1/create-qr-code/?size=240x240&data=" + encodeURIComponent(payUrl);
    const spotLabel = cp ? cp.spotLabel : "";

    currentQrMeta = { cpId, siteName: currentSiteName, spotLabel, qrSrc };
    document.getElementById("qrCpTitle").textContent = currentSiteName + " · " + cpId;
    document.getElementById("qrSpotDesc").textContent = spotLabel ? ("安装位置：" + spotLabel) : "";
    document.getElementById("qrImg").src = qrSrc;
    document.getElementById("qrDirectLink").href = payUrl;
    document.getElementById("qrModal").classList.remove("hidden");
  }

  function printQrSticker() {
    if (!currentQrMeta) return;
    const m = currentQrMeta;
    const w = window.open("", "_blank", "width=420,height=560");
    if (!w) { alert("请允许浏览器弹出打印窗口"); return; }
    w.document.write(
      '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><title>桩贴打印 - ' + m.cpId + '</title>' +
      '<style>body{margin:0;padding:24px;display:flex;justify-content:center;font-family:-apple-system,sans-serif;}' +
      '.sticker{width:320px;border:3px solid #1B4D89;border-radius:16px;overflow:hidden;text-align:center;}' +
      '.top{background:#1B4D89;color:#fff;padding:16px 12px;}.t1{font-size:20px;font-weight:800;}.t2{font-size:12px;opacity:0.9;margin-top:4px;}' +
      '.body{padding:18px 16px;}.cp{font-size:22px;font-weight:800;color:#1B4D89;margin:6px 0;}.spot{font-size:14px;color:#334155;font-weight:700;}' +
      '.foot{background:#EEF4FA;color:#1B4D89;padding:10px;font-size:12px;font-weight:700;}</style></head><body>' +
      '<div class="sticker"><div class="top"><div class="t1">⚡ 东山优能 · 扫码充电</div><div class="t2">' + m.siteName + '</div></div>' +
      '<div class="body"><div class="spot">' + (m.spotLabel || '7kW 交流慢充') + '</div><div class="cp">' + m.cpId + '</div>' +
      '<img src="' + m.qrSrc + '" style="width:210px;height:210px;margin:10px 0;" />' +
      '<div style="font-size:13px;color:#475569;">微信扫一扫 · 预付直充 · 余款原路秒退</div></div>' +
      '<div class="foot">东山优能 DSUnit · 客服/报修请扫码查看</div></div>' +
      '<script>window.onload=function(){setTimeout(function(){window.print();},400);};<\\/script></body></html>'
    );
    w.document.close();
  }

  async function logout() {
    await fetch("/api/ops/auth/logout", { method: "POST" });
    window.location.href = "/ops/login";
  }

  function onOrgChange() {
    currentOrgId = document.getElementById("orgSelector").value;
    document.getElementById("kpiOrgSub").textContent = "租户: " + currentOrgId;
    document.getElementById("csvExportLink").href = "/api/sessions/export.csv?orgId=" + encodeURIComponent(currentOrgId);
    document.getElementById("empCsvLink").href = "/api/ops/reports/employees.csv?orgId=" + encodeURIComponent(currentOrgId);
    editorLoadedOrg = null;
    lbInputsInitialized = false;
    if (currentTab === "tariff") loadTariffEditor();
    if (currentTab === "reports") loadReports();
    refresh();
  }

  function switchTab(tab) {
    currentTab = tab;
    document.getElementById("viewOps").classList.toggle("hidden", tab !== "ops");
    document.getElementById("viewManage").classList.toggle("hidden", tab !== "manage");
    document.getElementById("viewReports").classList.toggle("hidden", tab !== "reports");
    document.getElementById("viewTariff").classList.toggle("hidden", tab !== "tariff");

    document.getElementById("tabBtnOps").classList.toggle("active", tab === "ops");
    document.getElementById("tabBtnManage").classList.toggle("active", tab === "manage");
    document.getElementById("tabBtnReports").classList.toggle("active", tab === "reports");
    document.getElementById("tabBtnTariff").classList.toggle("active", tab === "tariff");

    if (tab === "tariff" && editorLoadedOrg !== currentOrgId) loadTariffEditor();
    if (tab === "reports") loadReports();
  }

  async function applyLoadBalance() {
    const siteMaxPowerKw = Number(document.getElementById("lbMaxKw").value) || 1.5;
    const loadBalanceEnabled = document.getElementById("lbEnabled").checked;
    const res = await fetch("/api/ops/load-balance", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: currentOrgId, siteMaxPowerKw, loadBalanceEnabled })
    });
    if (res.status === 401) { window.location.href = "/ops/login"; return; }
    const data = await res.json();
    if (data.ok && data.loadBalance) {
      document.getElementById("lbMaxKw").value = data.loadBalance.siteMaxPowerKw;
    }
    refresh();
  }

  async function remoteUnlock(cpId) {
    const res = await fetch("/api/ops/charger/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: currentOrgId, chargePointId: cpId })
    });
    const data = await res.json();
    if (!data.ok) alert("解锁失败：" + data.error);
    else alert("已向 " + cpId + " 下发远程解锁指令 (UnlockConnector -> Unlocked)");
    refresh();
  }

  async function remoteReset(cpId) {
    if (!confirm("确认对 " + cpId + " 下发远程软重启指令 (Reset)？")) return;
    const res = await fetch("/api/ops/charger/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orgId: currentOrgId, chargePointId: cpId })
    });
    const data = await res.json();
    if (!data.ok) alert("重启失败：" + data.error);
    else alert("已下发软重启，" + cpId + " 将在 2 秒内自检恢复上线");
    refresh();
  }

  async function loadReports() {
    const cCount = document.getElementById("siteChargers").value || 10;
    const extra = document.getElementById("extraKwh").value || 0;
    const res = await fetch("/api/ops/reports?orgId=" + encodeURIComponent(currentOrgId) + "&chargerCount=" + cCount + "&extraKwh=" + extra);
    if (res.status === 401) { window.location.href = "/ops/login"; return; }
    const data = await res.json();

    document.getElementById("reportSiteTitle").textContent = data.siteName + " · 月度财务与员工用电报表";
    document.getElementById("empCsvLink").href = "/api/ops/reports/employees.csv?orgId=" + encodeURIComponent(currentOrgId);

    const f = data.finance;
    document.getElementById("financeB2cBox").innerHTML =
      '<div class="fin-row"><span>扫码有效订单数 / 充电电量</span><strong>' + f.b2cOrderCount + ' 笔 / ' + f.scanTotalKwh + ' kWh</strong></div>' +
      '<div class="fin-row"><span>车主实付总额（电费 + 服务费）</span><strong>' + fen(f.b2cActualFen) + '</strong></div>' +
      '<div class="fin-row"><span>其中：代收基础电费（归场站电表）</span><span>' + fen(f.b2cElecFen) + '</span></div>' +
      '<div class="fin-row"><span>其中：毛服务费收入</span><span>' + fen(f.b2cSvcFen) + '</span></div>' +
      '<div class="fin-row"><span>扣减：微信支付通道费 (' + (f.wxFeeRateBp / 100).toFixed(2) + '%)</span><span style="color:var(--red);">-' + fen(f.wxFeeFen) + '</span></div>' +
      '<div class="fin-row"><span>场地甲方/酒店服务费分成 (' + f.hostSharePct + '%)</span><strong style="color:var(--green);">' + fen(f.hostShareFen) + '</strong></div>' +
      '<div class="fin-row"><span>东山优能净服务费留存</span><strong style="color:var(--blue);font-size:16px;">' + fen(f.dsunitNetFen) + '</strong></div>';

    const st = f.b2bSettlement;
    document.getElementById("financeB2bBox").innerHTML =
      '<div class="fin-row"><span>场站托管规模</span><strong>' + st.chargerCount + ' 台 7kW 交流桩</strong></div>' +
      '<div class="fin-row"><span>员工 RFID 刷卡实测电量</span><strong>' + f.rfidTotalKwh + ' kWh</strong></div>' +
      '<div class="fin-row"><span>账单计费总电量（含叠加模拟）</span><strong>' + st.totalKwh.toFixed(2) + ' kWh</strong></div>' +
      '<div class="fin-row"><span>合同保底线 / 临界电量</span><span>' + fen(st.siteMinGuaranteeFen) + ' / ' + st.thresholdKwh + ' 度</span></div>' +
      '<div class="fin-row"><span>按度实结折算金额</span><span>' + fen(st.actualByEnergyFen) + '</span></div>' +
      '<div class="fin-row"><span>本月 B2B 应收服务费</span><strong style="color:var(--blue);font-size:16px;">' + fen(st.payableFen) + ' ' +
      (st.triggeredMinimum ? '<span class="pill pill-warn">触发保底</span>' : '<span class="pill pill-ok">按实结</span>') + '</strong></div>';

    const empEl = document.getElementById("empReportRows");
    if (!data.employeeReport.length) {
      empEl.innerHTML = '<tr><td colspan="7" class="muted">当前场站暂无员工 RFID 刷卡或额度记录</td></tr>';
    } else {
      empEl.innerHTML = data.employeeReport.map(e => {
        const modeTag = e.billingMode === "prepaid"
          ? '<span class="pill pill-warn">储值/补贴</span>'
          : '<span class="pill pill-blue">免费/统付</span>';
        const balText = e.billingMode === "prepaid" ? '<strong>' + fen(e.currentBalanceFen) + '</strong>' : '<span class="muted">不限额</span>';
        return '<tr>' +
          '<td class="mono"><strong>' + e.idTag + '</strong></td>' +
          '<td>' + e.label + ' ' + modeTag + '</td>' +
          '<td class="mono" style="color:var(--green);">+' + fen(e.topupFen) + '</td>' +
          '<td class="mono" style="color:var(--red);">-' + fen(e.consumedFen) + '</td>' +
          '<td class="mono">' + balText + '</td>' +
          '<td><strong>' + e.totalKwh.toFixed(2) + ' kWh</strong> (' + e.sessionCount + '次)</td>' +
          '<td class="muted">' + new Date(e.lastChargedAt).toLocaleString() + '</td>' +
        '</tr>';
      }).join("");
    }
  }

  function selectBrush(p) {
    activeBrush = p;
    periods.forEach(item => document.getElementById("brush_" + item).classList.toggle("active", item === p));
  }

  function formatSlotTime(idx) {
    const h = String(Math.floor(idx / 2)).padStart(2, "0");
    return h + ":" + (idx % 2 === 0 ? "00" : "30");
  }

  function getPeriodPricesLi() {
    const map = {};
    periods.forEach(p => {
      map[p] = {
        elecPriceLi: Math.max(0, Math.round((Number(document.getElementById("p_" + p + "_elec").value) || 0) * 1000)),
        svcPriceLi: Math.max(0, Math.round((Number(document.getElementById("p_" + p + "_svc").value) || 0) * 1000))
      };
    });
    return map;
  }

  function syncPeriodPrices() {
    const priceMap = getPeriodPricesLi();
    editorSlots = editorSlots.map((s, idx) => ({
      slot: idx, period: s.period,
      elecPriceLi: priceMap[s.period].elecPriceLi,
      svcPriceLi: priceMap[s.period].svcPriceLi
    }));
    renderSlotGrid();
  }

  function paintSlot(idx) {
    const priceMap = getPeriodPricesLi();
    editorSlots[idx] = {
      slot: idx, period: activeBrush,
      elecPriceLi: priceMap[activeBrush].elecPriceLi,
      svcPriceLi: priceMap[activeBrush].svcPriceLi
    };
    renderSlotGrid();
  }

  function renderSlotGrid() {
    const priceMap = getPeriodPricesLi();
    const counts = { valley: 0, flat: 0, peak: 0, super_peak: 0 };
    editorSlots.forEach(s => { counts[s.period] = (counts[s.period] || 0) + 1; });

    periods.forEach(p => {
      document.getElementById("p_" + p + "_sum").textContent = "¥" + ((priceMap[p].elecPriceLi + priceMap[p].svcPriceLi) / 1000).toFixed(3);
      document.getElementById("p_" + p + "_cnt").textContent = counts[p] + " 格 (" + (counts[p] * 0.5).toFixed(1) + "h)";
    });

    document.getElementById("slotGrid").innerHTML = editorSlots.map((s, idx) => {
      const totalYuan = ((s.elecPriceLi + s.svcPriceLi) / 1000).toFixed(2);
      return '<div class="slot-cell p-' + s.period + '" onmousedown="isMouseDown=true;paintSlot(' + idx + ')" onmouseenter="if(isMouseDown)paintSlot(' + idx + ')">' +
        '<div class="slot-time">' + formatSlotTime(idx) + '</div><div class="slot-price">¥' + totalYuan + '</div></div>';
    }).join("");
  }

  function updateB2bPreview() {
    const minPer = Number(document.getElementById("cfgMinPerChargerYuan").value) || 0;
    const rate = Number(document.getElementById("cfgB2bRateYuan").value) || 0.15;
    const threshold = rate > 0 ? ((minPer * 10) / rate).toFixed(1) : "0";
    document.getElementById("b2bRuleHint").innerHTML =
      '<strong>10 桩标准场站测算：</strong>全场月保底 <strong>¥' + (minPer * 10).toFixed(2) + '</strong>，超过 <strong>' + threshold + ' 度</strong> 后按 <strong>¥' + rate.toFixed(2) + '/度</strong> 实结。';
  }

  async function loadTariffEditor() {
    const res = await fetch("/api/ops/tariff?orgId=" + encodeURIComponent(currentOrgId));
    if (res.status === 401) { window.location.href = "/ops/login"; return; }
    const cfg = await res.json();
    const t = cfg.tariff;
    const r = cfg.rules;

    document.getElementById("tariffVerPill").textContent = currentOrgId + " · 当前版本 v" + t.version;
    document.getElementById("cfgName").value = t.name;
    document.getElementById("saveMsg").textContent = "";

    const defaults = {
      valley: { elec: 0.317, svc: 0.20 }, flat: { elec: 0.679, svc: 0.20 },
      peak: { elec: 1.088, svc: 0.20 }, super_peak: { elec: 1.360, svc: 0.20 }
    };
    periods.forEach(p => {
      const found = t.slots.find(s => s.period === p);
      if (found) { defaults[p].elec = found.elecPriceLi / 1000; defaults[p].svc = found.svcPriceLi / 1000; }
      document.getElementById("p_" + p + "_elec").value = defaults[p].elec.toFixed(3);
      document.getElementById("p_" + p + "_svc").value = defaults[p].svc.toFixed(2);
    });

    editorSlots = t.slots.map(s => ({ ...s }));
    document.getElementById("cfgSafetyYuan").value = (r.safetyBufferFen / 100).toFixed(2);
    document.getElementById("cfgHostSharePct").value = r.hostSharePct ?? 30;
    document.getElementById("cfgWxFeePct").value = ((r.wxFeeRateBp ?? 60) / 100).toFixed(2);
    document.getElementById("cfgFlatFeeYuan").value = (t.flatFeeFen / 100).toFixed(2);
    document.getElementById("cfgMinPerChargerYuan").value = (r.minFeePerChargerFen / 100).toFixed(0);
    document.getElementById("cfgB2bRateYuan").value = (r.b2bUnitRateLi / 1000).toFixed(2);

    renderSlotGrid();
    updateB2bPreview();
    editorLoadedOrg = currentOrgId;
  }

  function applyPreset(type) {
    if (type === "meizhou_b2c" || type === "meizhou_b2b") {
      const svc = type === "meizhou_b2c" ? "0.20" : "0.15";
      document.getElementById("cfgName").value = type === "meizhou_b2c" ? "梅州工商业48时段(B2C标准)" : "梅州单位内部48时段(B2B托管)";
      document.getElementById("p_valley_elec").value = "0.317"; document.getElementById("p_valley_svc").value = svc;
      document.getElementById("p_flat_elec").value = "0.679"; document.getElementById("p_flat_svc").value = svc;
      document.getElementById("p_peak_elec").value = "1.088"; document.getElementById("p_peak_svc").value = svc;
      document.getElementById("p_super_peak_elec").value = "1.360"; document.getElementById("p_super_peak_svc").value = svc;
      const priceMap = getPeriodPricesLi();
      editorSlots = Array.from({ length: 48 }, (_, slot) => {
        const h = Math.floor(slot / 2);
        let period = "flat";
        if (h >= 0 && h < 8) period = "valley";
        else if ((h >= 10 && h < 12) || (h >= 14 && h < 19)) period = "peak";
        return { slot, period, elecPriceLi: priceMap[period].elecPriceLi, svcPriceLi: priceMap[period].svcPriceLi };
      });
    } else if (type === "flat_single") {
      document.getElementById("cfgName").value = "全天单一一口价(1.00元/度)";
      document.getElementById("p_flat_elec").value = "0.700"; document.getElementById("p_flat_svc").value = "0.30";
      const priceMap = getPeriodPricesLi();
      editorSlots = Array.from({ length: 48 }, (_, slot) => ({
        slot, period: "flat", elecPriceLi: priceMap.flat.elecPriceLi, svcPriceLi: priceMap.flat.svcPriceLi
      }));
    }
    renderSlotGrid();
    document.getElementById("saveMsg").textContent = "已应用预设，点击「保存并发布新版本」生效";
  }

  async function saveTariffConfig() {
    syncPeriodPrices();
    const payload = {
      name: document.getElementById("cfgName").value.trim(),
      slots: editorSlots,
      flatFeeFen: Math.round((Number(document.getElementById("cfgFlatFeeYuan").value) || 0) * 100),
      rules: {
        safetyBufferFen: Math.round((Number(document.getElementById("cfgSafetyYuan").value) || 0) * 100),
        hostSharePct: Number(document.getElementById("cfgHostSharePct").value) || 30,
        wxFeeRateBp: Math.round((Number(document.getElementById("cfgWxFeePct").value) || 0.6) * 100),
        minFeePerChargerFen: Math.round((Number(document.getElementById("cfgMinPerChargerYuan").value) || 0) * 100),
        b2bUnitRateLi: Math.round((Number(document.getElementById("cfgB2bRateYuan").value) || 0.15) * 1000)
      }
    };

    const res = await fetch("/api/ops/tariff?orgId=" + encodeURIComponent(currentOrgId), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (data.ok) {
      document.getElementById("tariffVerPill").textContent = currentOrgId + " · 当前版本 v" + data.config.tariff.version;
      document.getElementById("saveMsg").textContent = "已保存并发布 v" + data.config.tariff.version + "（已持久化落盘）";
      refresh();
    } else {
      alert("保存失败：" + data.error);
    }
  }

  async function prepay(cpId, yuan) {
    const res = await fetch("/api/ops/pay/prepay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: currentOrgId, chargePointId: cpId, prepaidYuan: yuan })
    });
    const data = await res.json();
    if (!data.ok) alert("启桩失败（已自动触发全额退款）：" + data.error);
    refresh();
  }

  async function stopOrder(outTradeNo) {
    await fetch("/api/ops/pay/stop", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outTradeNo })
    });
    refresh();
  }

  async function forceCloseOrder(outTradeNo) {
    if (!confirm("确认按当前已计电表强制结单并原路退还剩余预付款？")) return;
    await fetch("/api/ops/pay/force-close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ outTradeNo })
    });
    refresh();
  }

  async function forceCloseSession(transactionId) {
    if (!confirm("确认强制结束会话 #" + transactionId + "？（若关联预付订单将同步退差）")) return;
    await fetch("/api/ops/pay/force-close", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ transactionId })
    });
    refresh();
  }

  async function addRfid() {
    const rawTag = document.getElementById("rfidInput").value.trim();
    const label = document.getElementById("rfidLabel").value.trim();
    const billingMode = document.getElementById("rfidMode").value;
    const initialBalanceYuan = Number(document.getElementById("rfidInitYuan").value) || 0;
    if (!rawTag) return;

    const res = await fetch("/api/ops/rfid/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: currentOrgId, rawTag, label, billingMode, initialBalanceYuan })
    });
    const data = await res.json();
    document.getElementById("rfidInput").value = "";
    document.getElementById("rfidLabel").value = "";
    document.getElementById("rfidVariantHint").textContent =
      "已生成三态索引 -> 原文: " + data.variants.tagRaw + " | 大端Hex: " + data.variants.tagHexBe + " | 小端Hex: " + data.variants.tagHexLe;
    refresh();
  }

  function statusPill(st) {
    if (st === "CHARGING" || st === "COMPLETED") return '<span class="pill pill-ok">' + st + '</span>';
    if (st === "START_FAILED" || st === "REFUND_FAILED" || st === "STALE_SESSION") return '<span class="pill pill-err">' + st + '</span>';
    return '<span class="pill pill-warn">' + st + '</span>';
  }

  async function refresh() {
    const cCount = document.getElementById("siteChargers").value || 10;
    const extra = document.getElementById("extraKwh").value || 0;
    const res = await fetch("/api/ops/overview?orgId=" + encodeURIComponent(currentOrgId) + "&chargerCount=" + cCount + "&extraKwh=" + extra);
    if (res.status === 401) { window.location.href = "/ops/login"; return; }
    const data = await res.json();

    currentOrgId = data.orgId;
    currentSiteName = data.siteName || currentOrgId;
    document.getElementById("userBadge").textContent = "👤 " + data.user.displayName;
    document.getElementById("kpiOrgSub").textContent = "租户: " + currentOrgId;
    document.getElementById("csvExportLink").href = "/api/sessions/export.csv?orgId=" + encodeURIComponent(currentOrgId);

    const sel = document.getElementById("orgSelector");
    const btnNewOrg = document.getElementById("btnNewOrg");
    const lockedBadge = document.getElementById("lockedOrgBadge");
    if (data.user.role === "super_admin") {
      sel.classList.remove("hidden");
      btnNewOrg.classList.remove("hidden");
      lockedBadge.classList.add("hidden");
      const existingIds = Array.from(sel.options).map(o => o.value).join(",");
      const newIds = data.organizations.map(o => o.id).join(",");
      if (existingIds !== newIds) {
        sel.innerHTML = data.organizations.map(o => '<option value="' + o.id + '">' + o.name + '</option>').join("");
      }
      sel.value = currentOrgId;
    } else {
      sel.classList.add("hidden");
      btnNewOrg.classList.add("hidden");
      lockedBadge.classList.remove("hidden");
      lockedBadge.textContent = "🔒 " + data.siteName;
    }

    if (data.currentSlot && data.tariffMeta) {
      const s = data.currentSlot;
      document.getElementById("slotBadge").textContent =
        "v" + data.tariffMeta.version + " · 时段 #" + s.slot + " (" + (periodName[s.period] || s.period) + ") · 电" + (s.elecPriceLi/1000).toFixed(3) + " + 服" + (s.svcPriceLi/1000).toFixed(2) + " 元/度";
    }

    const lb = data.loadBalance;
    if (lb) {
      if (!lbInputsInitialized) {
        document.getElementById("lbMaxKw").value = lb.siteMaxPowerKw;
        document.getElementById("lbEnabled").checked = lb.enabled;
        lbInputsInitialized = true;
      }
      const pct = Math.min(100, Math.round((lb.estimatedTotalKw / Math.max(0.1, lb.siteMaxPowerKw)) * 100));
      const bar = document.getElementById("lbBar");
      bar.style.width = pct + "%";
      bar.classList.toggle("throttled", lb.throttled);

      const pill = document.getElementById("lbStatusPill");
      if (!lb.enabled) {
        pill.className = "pill pill-err";
        pill.textContent = "已关闭限流（无跳闸保护）";
      } else if (lb.throttled) {
        pill.className = "pill pill-warn";
        pill.textContent = "⚡ 防跳闸限流中：单桩 " + lb.targetAmpsPerCharger + "A";
      } else {
        pill.className = "pill pill-ok";
        pill.textContent = "功率充裕：满速 32A";
      }
      document.getElementById("lbSummary").textContent =
        "当前在充 " + lb.activeChargerCount + " 台 · 实时总功率 " + lb.estimatedTotalKw.toFixed(1) + " kW / 配电红线 " + lb.siteMaxPowerKw + " kW（单桩配额 " + lb.targetAmpsPerCharger + "A）";
      document.getElementById("kpiLoadSub").textContent =
        "实时负荷 " + lb.estimatedTotalKw.toFixed(1) + " / " + lb.siteMaxPowerKw + " kW" + (lb.throttled ? " · 限流中" : "");
    }

    const swipeCount = (data.unrecognizedSwipes || []).length;
    const manageBadge = document.getElementById("manageBadge");
    if (swipeCount > 0) {
      manageBadge.textContent = String(swipeCount);
      manageBadge.classList.remove("hidden");
    } else {
      manageBadge.classList.add("hidden");
    }

    const faulted = data.chargers.filter(cp => cp.connectors && cp.connectors[1] && cp.connectors[1].status === "Faulted");
    const banner = document.getElementById("faultBanner");
    if (faulted.length) {
      banner.classList.remove("hidden");
      document.getElementById("faultList").innerHTML = faulted.map(cp =>
        '<div class="row" style="justify-content:space-between;background:#fff;padding:8px 12px;border-radius:8px;margin-top:6px;">' +
          '<span><strong>' + cp.chargePointId + '</strong> (' + cp.spotLabel + ') · <span class="pill pill-err">Faulted (过温/急停)</span></span>' +
          '<div class="row">' +
            '<button class="btn btn-warn btn-sm" onclick="remoteUnlock(\\'' + cp.chargePointId + '\\')">🔓 远程解锁枪口</button>' +
            '<button class="btn btn-danger btn-sm" onclick="remoteReset(\\'' + cp.chargePointId + '\\')">🔄 远程软重启急救</button>' +
          '</div>' +
        '</div>'
      ).join("");
    } else {
      banner.classList.add("hidden");
    }

    latestChargersMap = {};
    data.chargers.forEach(cp => { latestChargersMap[cp.chargePointId] = cp; });

    const onlineCount = data.chargers.filter(c => c.online).length;
    document.getElementById("kpiOnline").textContent = onlineCount + " / " + data.chargers.length;
    document.getElementById("kpiKwh").textContent = data.settlement.totalKwh.toFixed(2) + " kWh";
    document.getElementById("kpiB2b").textContent = fen(data.settlement.payableFen);
    document.getElementById("kpiB2bSub").textContent = data.settlement.triggeredMinimum
      ? "未达 " + data.settlement.thresholdKwh + " 度，触发保底"
      : "已超阈值，按实结计费";
    document.getElementById("kpiOrders").textContent = data.orders.length + " / " + data.refunds.length;
    if (data.rules) {
      document.getElementById("kpiBufferSub").textContent =
        (data.rules.safetyBufferFen / 100).toFixed(2) + " 元安全垫自动停机已启用";
      document.getElementById("b2bCardTitle").textContent =
        "B2B 全场打包月度保底结算单（" + (data.rules.minFeePerChargerFen / 100).toFixed(0) + "元/桩 · 超额" + (data.rules.b2bUnitRateLi / 1000).toFixed(2) + "元/度）";
    }

    const activeDevices = data.chargers.filter(cp => cp.provisionStatus !== "PENDING");
    const cEl = document.getElementById("chargerList");
    if (!activeDevices.length) {
      cEl.innerHTML = '<div class="muted">当前场站暂无已上线设备，请等待设备连接后查看状态。</div>';
    } else {
      cEl.innerHTML = activeDevices.map(cp => {
        const conn1 = cp.connectors && cp.connectors[1] ? cp.connectors[1].status : "Unknown";
        const isFault = conn1 === "Faulted";
        const h5Url = "/m/pay/" + encodeURIComponent(cp.chargePointId) + "?orgId=" + encodeURIComponent(currentOrgId);
        const powerBadge = cp.livePowerKw > 0
          ? ' <span class="pill ' + (cp.allocatedAmps < 32 ? 'pill-warn' : 'pill-ok') + '">' + cp.allocatedAmps + 'A · ' + cp.livePowerKw + 'kW</span>'
          : '';
        const statusBadge = (cp.online ? '<span class="pill pill-ok">在线</span>' : '<span class="pill pill-err">离线</span>') +
          ' <span class="pill ' + (isFault ? 'pill-err' : 'pill-blue') + '">' + conn1 + '</span>' + powerBadge;

        return '<div style="border:1.5px solid ' + (isFault ? '#FCA5A5' : 'var(--border)') + ';background:' + (isFault ? '#FEF2F2' : '#fff') + ';border-radius:8px;padding:12px;margin-bottom:10px;">' +
          '<div class="row" style="justify-content:space-between;margin-bottom:8px;">' +
            '<div><strong>' + cp.chargePointId + '</strong> <span class="muted">· ' + cp.spotLabel + '</span></div>' +
            '<span>' + statusBadge + '</span>' +
          '</div>' +
          '<div class="row">' +
            '<a class="btn btn-green btn-sm" href="' + h5Url + '" target="_blank">📱 扫码 H5</a>' +
            '<button class="btn btn-outline btn-sm" onclick="openQrModal(\\'' + cp.chargePointId + '\\')">桩贴码</button>' +
            '<button class="btn btn-sm" onclick="prepay(\\'' + cp.chargePointId + '\\', 10)">直测 ¥10</button>' +
            '<button class="btn btn-outline btn-sm" onclick="remoteUnlock(\\'' + cp.chargePointId + '\\')">解锁</button>' +
            '<button class="btn btn-outline btn-sm" onclick="remoteReset(\\'' + cp.chargePointId + '\\')">重启</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }

    const mRows = document.getElementById("managedChargerRows");
    if (!data.chargers.length) {
      mRows.innerHTML = '<tr><td colspan="5" class="muted">当前场站暂无充电桩记录。</td></tr>';
    } else {
      mRows.innerHTML = data.chargers.map(cp => {
        const isPending = cp.provisionStatus === "PENDING";
        const statePill = isPending
          ? '<span class="pill pill-gray">待入网</span>'
          : (cp.online ? '<span class="pill pill-ok">在线</span>' : '<span class="pill pill-err">离线</span>');
        const removeBtn = isPending
          ? ' <button class="btn btn-danger btn-sm" onclick="deletePendingCharger(\\'' + cp.chargePointId + '\\')">移除</button>'
          : '';
        return '<tr>' +
          '<td class="mono"><strong>' + cp.chargePointId + '</strong></td>' +
          '<td>' + cp.spotLabel + '</td>' +
          '<td class="muted">' + cp.model + ' · ' + cp.ratedKw + 'kW</td>' +
          '<td>' + statePill + '</td>' +
          '<td><div class="row">' +
            '<button class="btn btn-sm" onclick="openProvisionModal(\\'' + cp.chargePointId + '\\')">🛠️ 接入配置</button>' +
            '<button class="btn btn-outline btn-sm" onclick="openQrModal(\\'' + cp.chargePointId + '\\')">🖨️ 桩贴二维码</button>' +
            removeBtn +
          '</div></td>' +
        '</tr>';
      }).join("");
    }

    const oEl = document.getElementById("orderRows");
    if (!data.orders.length) {
      oEl.innerHTML = '<tr><td colspan="5" class="muted">点击左侧「📱 扫码 H5」体验车主扫码支付流程</td></tr>';
    } else {
      oEl.innerHTML = data.orders.map(o => {
        const remain = Math.max(0, o.prepaidFen - o.actualFen);
        const verTag = o.tariffSnapshot ? '<span class="pill pill-blue">v' + o.tariffSnapshot.version + '</span>' : '';
        let actionHtml = '<span class="muted">' + (o.stopReason || "-") + '</span>';
        if (o.status === "CHARGING") {
          actionHtml = '<button class="btn btn-danger btn-sm" onclick="stopOrder(\\'' + o.outTradeNo + '\\')">停止</button>';
        } else if (o.status === "STOPPING" || o.status === "STALE_SESSION") {
          actionHtml = '<button class="btn btn-danger btn-sm" onclick="forceCloseOrder(\\'' + o.outTradeNo + '\\')">强制结单退差</button>';
        }
        return '<tr>' +
          '<td class="mono">' + o.outTradeNo + ' ' + verTag + '<div class="muted">' + (o.totalEnergyWh/1000).toFixed(2) + ' kWh</div></td>' +
          '<td>' + statusPill(o.status) + '</td>' +
          '<td>' + fen(o.prepaidFen) + ' / <strong>' + fen(o.actualFen) + '</strong><div class="muted">电' + fen(o.elecFeeFen) + ' + 服' + fen(o.svcFeeFen) + ' (余' + fen(remain) + ')</div></td>' +
          '<td><strong>' + fen(o.refundFen) + '</strong></td>' +
          '<td>' + actionHtml + '</td>' +
        '</tr>';
      }).join("");
    }

    const sEl = document.getElementById("swipeList");
    if (!data.unrecognizedSwipes.length) {
      sEl.innerHTML = '<div class="muted">暂无未识别刷卡（在模拟器终端按 u 键模拟新员工贴门禁卡）</div>';
    } else {
      sEl.innerHTML = data.unrecognizedSwipes.map(sw =>
        '<div class="row" style="justify-content:space-between;background:#FFFBEB;padding:8px 10px;border-radius:6px;margin-bottom:8px;">' +
          '<span class="mono"><strong>' + sw.idTag + '</strong> (' + sw.chargePointId + ' · ' + sw.count + '次)</span>' +
          '<button class="btn btn-sm" onclick="openClaimModal(\\'' + sw.idTag + '\\')">一键认领入库</button>' +
        '</div>'
      ).join("");
    }

    latestTagsMap = {};
    data.idTags.forEach(t => { latestTagsMap[t.tagId.toUpperCase()] = t; });

    const tEl = document.getElementById("tagRows");
    if (!data.idTags.length) {
      tEl.innerHTML = '<tr><td colspan="4" class="muted">当前场站暂无已登记 RFID 卡</td></tr>';
    } else {
      tEl.innerHTML = data.idTags.map(t => {
        const isPrepaid = (t.billingMode ?? "postpaid") === "prepaid";
        const modeBadge = isPrepaid
          ? '<span class="pill pill-warn">储值/补贴</span>'
          : '<span class="pill pill-blue">免费/统付</span>';
        const balDisplay = isPrepaid ? '<strong>' + fen(t.balanceFen) + '</strong>' : '<span class="muted">不限额</span>';
        const lockHint = (t.activeTxId !== null && t.activeTxId !== undefined)
          ? ' <span class="pill pill-err">占用#' + t.activeTxId + '</span>'
          : '';
        return '<tr>' +
          '<td class="mono"><strong>' + t.tagId + '</strong>' + lockHint + '</td>' +
          '<td>' + t.label + ' ' + modeBadge + '</td>' +
          '<td class="mono">' + balDisplay + '</td>' +
          '<td><div class="row">' +
            '<button class="btn btn-sm" onclick="openEditCardModal(\\'' + t.tagId + '\\')">设置/调额</button>' +
            '<button class="btn btn-outline btn-sm" onclick="openLedgerModal(\\'' + t.tagId + '\\')">流水</button>' +
          '</div></td>' +
        '</tr>';
      }).join("");
    }

    const sessEl = document.getElementById("sessionRows");
    if (!data.sessions || !data.sessions.length) {
      sessEl.innerHTML = '<tr><td colspan="6" class="muted">暂无充电会话（模拟器按 a 键模拟 RFID 刷卡充电）</td></tr>';
    } else {
      sessEl.innerHTML = data.sessions.map(s => {
        const stopWh = s.meterStopWh ?? s.lastMeterWh ?? s.meterStartWh;
        const kwh = ((stopWh - s.meterStartWh) / 1000).toFixed(2);
        const srcPill = s.triggerSource === "rfid"
          ? '<span class="pill pill-blue">RFID刷卡</span>'
          : '<span class="pill pill-ok">' + s.triggerSource + '</span>';
        const stHtml = s.stoppedAt
          ? '<span class="pill pill-ok">已结束</span>'
          : '<span class="pill pill-warn">充电中</span> <button class="btn btn-danger btn-sm" style="margin-left:4px;" onclick="forceCloseSession(' + s.transactionId + ')">强结</button>';
        const startStr = s.startedAt ? new Date(s.startedAt).toLocaleTimeString() : "-";
        const stopStr = s.stoppedAt ? new Date(s.stoppedAt).toLocaleTimeString() : "进行中";
        return '<tr>' +
          '<td class="mono">#' + s.transactionId + '</td>' +
          '<td>' + s.chargePointId + ' #' + s.connectorId + '</td>' +
          '<td>' + srcPill + ' <span class="mono">' + s.idTag + '</span></td>' +
          '<td><strong>' + kwh + ' kWh</strong></td>' +
          '<td class="muted">' + startStr + ' → ' + stopStr + '</td>' +
          '<td>' + stHtml + '</td>' +
        '</tr>';
      }).join("");
    }

    if (currentTab === "reports") loadReports();
  }

  refresh();
  setInterval(refresh, 2000);
</script>
</body>
</html>`;
}