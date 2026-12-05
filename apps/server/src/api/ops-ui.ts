export function renderOpsDashboardHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>东山优能 · DSUnit 商业运营中控 MVP</title>
<style>
  :root { --blue: #1B4D89; --blue-light: #EEF4FA; --bg: #F6F8FB; --card: #FFFFFF; --text: #1E293B; --muted: #64748B; --border: #E2E8F0; --green: #16A34A; --amber: #D97706; --red: #DC2626; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; background: var(--bg); color: var(--text); }
  header { background: var(--blue); color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; }
  .brand { font-size: 18px; font-weight: 700; letter-spacing: 0.5px; display: flex; align-items: center; gap: 10px; }
  .badge { background: rgba(255,255,255,0.18); padding: 4px 10px; border-radius: 999px; font-size: 12px; }
  .org-select { background: rgba(255,255,255,0.16); color: #fff; border: 1px solid rgba(255,255,255,0.35); border-radius: 8px; padding: 5px 10px; font-size: 13px; font-weight: 600; cursor: pointer; }
  .org-select option { color: #0F172A; background: #fff; }
  .nav-tabs { background: #fff; border-bottom: 1px solid var(--border); padding: 0 24px; display: flex; gap: 6px; }
  .tab-btn { background: transparent; border: none; border-bottom: 3px solid transparent; padding: 12px 16px; font-size: 14px; font-weight: 600; color: var(--muted); cursor: pointer; }
  .tab-btn.active { color: var(--blue); border-bottom-color: var(--blue); }
  main { max-width: 1280px; margin: 20px auto; padding: 0 20px 40px; }
  .hidden { display: none !important; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 18px; }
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
  .btn-danger { background: var(--red); }
  .btn-sm { padding: 4px 8px; font-size: 11px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .pill-ok { background: #DCFCE7; color: #166534; }
  .pill-warn { background: #FEF3C7; color: #92400E; }
  .pill-err { background: #FEE2E2; color: #991B1B; }
  .pill-blue { background: var(--blue-light); color: var(--blue); }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  input, select { border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 13px; }
  .muted { color: var(--muted); font-size: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }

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
  .field label { display: block; font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  .field input { width: 100%; }

  /* 二维码弹窗 */
  .modal-mask { position: fixed; inset: 0; background: rgba(15,23,42,0.55); display: flex; align-items: center; justify-content: center; z-index: 100; }
  .modal-card { background: #fff; border-radius: 14px; padding: 22px; width: 340px; text-align: center; box-shadow: 0 12px 32px rgba(0,0,0,0.2); }
  .qr-img { width: 200px; height: 200px; margin: 12px auto; border: 1px solid var(--border); border-radius: 8px; padding: 6px; background: #fff; }
</style>
</head>
<body>
<header>
  <div class="brand">
    <span>⚡ 东山优能 · DSUnit 商业运营中控台</span>
    <select id="orgSelector" class="org-select" onchange="onOrgChange()">
      <option value="default-org">梅州东山优能 · 试点1号场 (default-org)</option>
    </select>
  </div>
  <div class="row">
    <span id="slotBadge" class="badge">当前时段加载中...</span>
    <a href="/" style="color:#fff;font-size:12px;text-decoration:underline;">切换 OCPP 抓包沙盒</a>
  </div>
</header>

<div class="nav-tabs">
  <button id="tabBtnOps" class="tab-btn active" onclick="switchTab('ops')">运营中控</button>
  <button id="tabBtnTariff" class="tab-btn" onclick="switchTab('tariff')">费用与费率设置</button>
</div>

<main>
  <!-- ==================== TAB 1: 运营中控 ==================== -->
  <div id="viewOps">
    <div class="kpis">
      <div class="card"><div class="kpi-title">在线充电桩</div><div id="kpiOnline" class="kpi-val">0 / 0</div><div id="kpiOrgSub" class="kpi-sub">租户: default-org</div></div>
      <div class="card"><div class="kpi-title">累计实测电量</div><div id="kpiKwh" class="kpi-val">0.00 kWh</div><div class="kpi-sub">含刷卡 + 扫码全部会话</div></div>
      <div class="card"><div class="kpi-title">B2B 月度应收 (保底模型)</div><div id="kpiB2b" class="kpi-val">¥500.00</div><div id="kpiB2bSub" class="kpi-sub">未达阈值，触发保底</div></div>
      <div class="card"><div class="kpi-title">微信预付 / 退款笔数</div><div id="kpiOrders" class="kpi-val">0 / 0</div><div id="kpiBufferSub" class="kpi-sub">3.00 元安全垫自动停机已启用</div></div>
    </div>

    <div class="grid-2">
      <div class="card">
        <h3>在线桩控 · 微信扫码 H5 入口</h3>
        <div id="chargerList" class="muted">等待 7kW 模拟器连接...</div>
      </div>

      <div class="card">
        <h3>微信 JSAPI 订单状态机 & 原路退款流水</h3>
        <table>
          <thead><tr><th>商户单号 / 费率版本</th><th>状态</th><th>预付 / 实消(电+服)</th><th>退差</th><th>操作</th></tr></thead>
          <tbody id="orderRows"><tr><td colspan="5" class="muted">暂无扫码预付订单</td></tr></tbody>
        </table>
      </div>
    </div>

    <div class="grid-2">
      <div class="card">
        <h3>零硬件成本 RFID 白名单（刷桩一键认领 + 三态录号）</h3>
        <div style="margin-bottom:10px;">
          <div class="muted" style="margin-bottom:6px;">最近未识别刷桩记录（模拟器按 <span class="mono">u</span> 键触发）：</div>
          <div id="swipeList" class="muted">暂无未识别刷卡</div>
        </div>
        <div class="row" style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);">
          <input id="rfidInput" placeholder="输入卡面十进制号或Hex" style="width:170px;" />
          <input id="rfidLabel" placeholder="员工姓名/备注" style="width:130px;" />
          <button class="btn" onclick="addRfid()">手动录入</button>
        </div>
        <div id="rfidVariantHint" class="muted" style="margin-top:6px;"></div>
        <table style="margin-top:10px;">
          <thead><tr><th>卡号</th><th>备注</th><th>状态</th></tr></thead>
          <tbody id="tagRows"></tbody>
        </table>
      </div>

      <div class="card">
        <h3 id="b2bCardTitle">梅州 B2B 全场打包月度账单模拟</h3>
        <div class="row" style="margin-bottom:12px;">
          <label class="muted">场站桩数:</label>
          <input id="siteChargers" type="number" value="10" min="1" max="100" style="width:70px;" onchange="refresh()" />
          <label class="muted">叠加模拟历史电量(度):</label>
          <input id="extraKwh" type="number" value="0" min="0" step="500" style="width:95px;" onchange="refresh()" />
        </div>
        <div id="settlementBox" style="background:var(--blue-light);padding:14px;border-radius:8px;font-size:13px;line-height:1.8;"></div>
      </div>
    </div>

    <div class="card">
      <div class="row" style="justify-content:space-between;margin-bottom:12px;">
        <h3 style="margin:0;">充电会话明细（含 RFID 员工刷卡 / 微信扫码）</h3>
        <a id="csvExportLink" href="/api/sessions/export.csv?orgId=default-org" class="btn btn-outline">导出对账 CSV</a>
      </div>
      <table>
        <thead><tr><th>会话ID</th><th>充电桩</th><th>来源 / 卡号</th><th>充电电量</th><th>开始 / 结束时间</th><th>状态</th></tr></thead>
        <tbody id="sessionRows"><tr><td colspan="6" class="muted">暂无充电会话</td></tr></tbody>
      </table>
    </div>
  </div>

  <!-- ==================== TAB 2: 费用与费率设置 ==================== -->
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
          <tr>
            <th>时段类型</th>
            <th>基础电费 (元/度)</th>
            <th>充电服务费 (元/度)</th>
            <th>合计单价 (元/度)</th>
            <th>当前已分配时段数</th>
          </tr>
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
            <strong style="font-size:13px;">选择时段画笔（点击或按住拖动下方 48 个半小时格子涂色）：</strong>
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
        <h3>微信预付风控 & 占位费规则</h3>
        <div class="form-grid">
          <div class="field"><label>防欠费自动停机安全垫 (元)</label><input id="cfgSafetyYuan" type="number" step="0.5" min="0" /></div>
          <div class="field"><label>单次固定启动费 (元)</label><input id="cfgFlatFeeYuan" type="number" step="0.1" min="0" /></div>
          <div class="field"><label>充满后占位豁免时长 (分钟)</label><input id="cfgIdleGraceMin" type="number" step="5" min="0" /></div>
          <div class="field"><label>超时占位单价 (元/分钟，0为关闭)</label><input id="cfgIdlePriceYuan" type="number" step="0.05" min="0" /></div>
          <div class="field"><label>单次占位费封顶 (元)</label><input id="cfgIdleCapYuan" type="number" step="1" min="0" /></div>
          <div class="field">
            <label>夜间免占位时段 (起 - 止小时)</label>
            <div class="row">
              <input id="cfgIdleFreeStart" type="number" min="0" max="23" style="width:70px;" />
              <span class="muted">点 至 次日</span>
              <input id="cfgIdleFreeEnd" type="number" min="0" max="23" style="width:70px;" />
              <span class="muted">点</span>
            </div>
          </div>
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

<!-- 扫码二维码弹窗 -->
<div id="qrModal" class="modal-mask hidden" onclick="closeQrModal(event)">
  <div class="modal-card" onclick="event.stopPropagation()">
    <div style="font-size:16px;font-weight:800;color:var(--blue);">⚡ 微信扫码充电演示</div>
    <div id="qrCpTitle" class="muted" style="margin-top:4px;"></div>
    <img id="qrImg" class="qr-img" alt="扫码充电二维码" />
    <div class="muted" style="line-height:1.6;margin-bottom:12px;">
      若用真手机扫码：请先在 VS Code <strong>Ports</strong> 里将 3000 端口 Visibility 设为 <strong>Public</strong>
    </div>
    <div class="row" style="justify-content:center;">
      <a id="qrDirectLink" href="#" target="_blank" class="btn btn-green">在浏览器直接打开 H5</a>
      <button class="btn btn-outline" onclick="document.getElementById('qrModal').classList.add('hidden')">关闭</button>
    </div>
  </div>
</div>

<script>
  const fen = (v) => "¥" + (Number(v || 0) / 100).toFixed(2);
  const periodName = { valley: "低谷", flat: "平段", peak: "高峰", super_peak: "尖峰" };
  const periods = ["valley", "flat", "peak", "super_peak"];

  let currentOrgId = "default-org";
  let currentTab = "ops";
  let activeBrush = "valley";
  let isMouseDown = false;
  let editorSlots = [];
  let editorLoadedOrg = null;

  document.addEventListener("mouseup", () => { isMouseDown = false; });

  function onOrgChange() {
    currentOrgId = document.getElementById("orgSelector").value;
    document.getElementById("kpiOrgSub").textContent = "租户: " + currentOrgId;
    document.getElementById("csvExportLink").href = "/api/sessions/export.csv?orgId=" + encodeURIComponent(currentOrgId);
    editorLoadedOrg = null;
    if (currentTab === "tariff") loadTariffEditor();
    refresh();
  }

  function openQrModal(cpId) {
    const payUrl = window.location.origin + "/m/pay/" + encodeURIComponent(cpId) + "?orgId=" + encodeURIComponent(currentOrgId);
    document.getElementById("qrCpTitle").textContent = cpId + " (" + currentOrgId + ")";
    document.getElementById("qrImg").src = "https://api.qrserver.com/v1/create-qr-code/?size=200x200&data=" + encodeURIComponent(payUrl);
    document.getElementById("qrDirectLink").href = payUrl;
    document.getElementById("qrModal").classList.remove("hidden");
  }

  function closeQrModal() {
    document.getElementById("qrModal").classList.add("hidden");
  }

  function switchTab(tab) {
    currentTab = tab;
    document.getElementById("viewOps").classList.toggle("hidden", tab !== "ops");
    document.getElementById("viewTariff").classList.toggle("hidden", tab !== "tariff");
    document.getElementById("tabBtnOps").classList.toggle("active", tab === "ops");
    document.getElementById("tabBtnTariff").classList.toggle("active", tab === "tariff");
    if (tab === "tariff" && editorLoadedOrg !== currentOrgId) {
      loadTariffEditor();
    }
  }

  function selectBrush(p) {
    activeBrush = p;
    periods.forEach(item => {
      document.getElementById("brush_" + item).classList.toggle("active", item === p);
    });
  }

  function formatSlotTime(idx) {
    const h = String(Math.floor(idx / 2)).padStart(2, "0");
    const m = idx % 2 === 0 ? "00" : "30";
    return h + ":" + m;
  }

  function getPeriodPricesLi() {
    const map = {};
    periods.forEach(p => {
      const elec = Math.max(0, Math.round((Number(document.getElementById("p_" + p + "_elec").value) || 0) * 1000));
      const svc = Math.max(0, Math.round((Number(document.getElementById("p_" + p + "_svc").value) || 0) * 1000));
      map[p] = { elecPriceLi: elec, svcPriceLi: svc };
    });
    return map;
  }

  function syncPeriodPrices() {
    const priceMap = getPeriodPricesLi();
    editorSlots = editorSlots.map((s, idx) => ({
      slot: idx,
      period: s.period,
      elecPriceLi: priceMap[s.period].elecPriceLi,
      svcPriceLi: priceMap[s.period].svcPriceLi
    }));
    renderSlotGrid();
  }

  function paintSlot(idx) {
    const priceMap = getPeriodPricesLi();
    editorSlots[idx] = {
      slot: idx,
      period: activeBrush,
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
      const sumYuan = ((priceMap[p].elecPriceLi + priceMap[p].svcPriceLi) / 1000).toFixed(3);
      document.getElementById("p_" + p + "_sum").textContent = "¥" + sumYuan;
      document.getElementById("p_" + p + "_cnt").textContent = counts[p] + " 格 (" + (counts[p] * 0.5).toFixed(1) + "h)";
    });

    const grid = document.getElementById("slotGrid");
    grid.innerHTML = editorSlots.map((s, idx) => {
      const totalYuan = ((s.elecPriceLi + s.svcPriceLi) / 1000).toFixed(2);
      return '<div class="slot-cell p-' + s.period + '" ' +
        'onmousedown="isMouseDown=true;paintSlot(' + idx + ')" ' +
        'onmouseenter="if(isMouseDown)paintSlot(' + idx + ')">' +
        '<div class="slot-time">' + formatSlotTime(idx) + '</div>' +
        '<div class="slot-price">¥' + totalYuan + '</div>' +
      '</div>';
    }).join("");
  }

  function updateB2bPreview() {
    const minPer = Number(document.getElementById("cfgMinPerChargerYuan").value) || 0;
    const rate = Number(document.getElementById("cfgB2bRateYuan").value) || 0.15;
    const tenMin = (minPer * 10).toFixed(2);
    const threshold = rate > 0 ? ((minPer * 10) / rate).toFixed(1) : "0";
    document.getElementById("b2bRuleHint").innerHTML =
      '<strong>10 桩标准场站测算：</strong>全场月保底 <strong>¥' + tenMin + '</strong>，当月总电量超过 <strong>' + threshold + ' 度</strong> 后自动切换按 <strong>¥' + rate.toFixed(2) + '/度</strong> 实结。';
  }

  async function loadTariffEditor() {
    const res = await fetch("/api/ops/tariff?orgId=" + encodeURIComponent(currentOrgId));
    const cfg = await res.json();
    const t = cfg.tariff;
    const r = cfg.rules;

    document.getElementById("tariffVerPill").textContent = currentOrgId + " · 当前版本 v" + t.version;
    document.getElementById("cfgName").value = t.name;
    document.getElementById("saveMsg").textContent = "";

    const defaults = {
      valley: { elec: 0.317, svc: 0.20 },
      flat: { elec: 0.679, svc: 0.20 },
      peak: { elec: 1.088, svc: 0.20 },
      super_peak: { elec: 1.360, svc: 0.20 }
    };
    periods.forEach(p => {
      const found = t.slots.find(s => s.period === p);
      if (found) {
        defaults[p].elec = found.elecPriceLi / 1000;
        defaults[p].svc = found.svcPriceLi / 1000;
      }
      document.getElementById("p_" + p + "_elec").value = defaults[p].elec.toFixed(3);
      document.getElementById("p_" + p + "_svc").value = defaults[p].svc.toFixed(2);
    });

    editorSlots = t.slots.map(s => ({ ...s }));
    document.getElementById("cfgSafetyYuan").value = (r.safetyBufferFen / 100).toFixed(2);
    document.getElementById("cfgFlatFeeYuan").value = (t.flatFeeFen / 100).toFixed(2);
    document.getElementById("cfgIdleGraceMin").value = Math.round(t.idleGraceSec / 60);
    document.getElementById("cfgIdlePriceYuan").value = (t.idlePricePerMinLi / 1000).toFixed(2);
    document.getElementById("cfgIdleCapYuan").value = (t.idleCapFen / 100).toFixed(2);
    document.getElementById("cfgIdleFreeStart").value = t.idleFreeStartHour;
    document.getElementById("cfgIdleFreeEnd").value = t.idleFreeEndHour;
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
      document.getElementById("p_valley_elec").value = "0.317";
      document.getElementById("p_valley_svc").value = svc;
      document.getElementById("p_flat_elec").value = "0.679";
      document.getElementById("p_flat_svc").value = svc;
      document.getElementById("p_peak_elec").value = "1.088";
      document.getElementById("p_peak_svc").value = svc;
      document.getElementById("p_super_peak_elec").value = "1.360";
      document.getElementById("p_super_peak_svc").value = svc;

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
      document.getElementById("p_flat_elec").value = "0.700";
      document.getElementById("p_flat_svc").value = "0.30";
      const priceMap = getPeriodPricesLi();
      editorSlots = Array.from({ length: 48 }, (_, slot) => ({
        slot,
        period: "flat",
        elecPriceLi: priceMap.flat.elecPriceLi,
        svcPriceLi: priceMap.flat.svcPriceLi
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
      idleGraceSec: Math.round((Number(document.getElementById("cfgIdleGraceMin").value) || 0) * 60),
      idlePricePerMinLi: Math.round((Number(document.getElementById("cfgIdlePriceYuan").value) || 0) * 1000),
      idleCapFen: Math.round((Number(document.getElementById("cfgIdleCapYuan").value) || 0) * 100),
      idleFreeStartHour: Number(document.getElementById("cfgIdleFreeStart").value) || 22,
      idleFreeEndHour: Number(document.getElementById("cfgIdleFreeEnd").value) || 8,
      rules: {
        safetyBufferFen: Math.round((Number(document.getElementById("cfgSafetyYuan").value) || 0) * 100),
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

  async function claimSwipe(rawTag) {
    const label = prompt("为卡号 " + rawTag + " 填写备注（如：张三-手机空白卡）：", "员工-" + rawTag.slice(-4));
    if (!label) return;
    await fetch("/api/ops/rfid/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: currentOrgId, rawTag, label })
    });
    refresh();
  }

  async function addRfid() {
    const rawTag = document.getElementById("rfidInput").value.trim();
    const label = document.getElementById("rfidLabel").value.trim();
    if (!rawTag) return;
    const res = await fetch("/api/ops/rfid/add", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ organizationId: currentOrgId, rawTag, label })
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
    const data = await res.json();

    // 动态同步租户下拉框选项
    if (Array.isArray(data.organizations)) {
      const sel = document.getElementById("orgSelector");
      const existingIds = Array.from(sel.options).map(o => o.value).join(",");
      const newIds = data.organizations.map(o => o.id).join(",");
      if (existingIds !== newIds) {
        sel.innerHTML = data.organizations.map(o => '<option value="' + o.id + '">' + o.name + '</option>').join("");
        sel.value = currentOrgId;
      }
    }

    if (data.currentSlot && data.tariffMeta) {
      const s = data.currentSlot;
      document.getElementById("slotBadge").textContent =
        "v" + data.tariffMeta.version + " · 时段 #" + s.slot + " (" + (periodName[s.period] || s.period) + ") · 电" + (s.elecPriceLi/1000).toFixed(3) + " + 服" + (s.svcPriceLi/1000).toFixed(2) + " 元/度";
    }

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
        "梅州 B2B 全场打包月度账单模拟（" + (data.rules.minFeePerChargerFen / 100).toFixed(0) + "元/桩保底 · 超额按" + (data.rules.b2bUnitRateLi / 1000).toFixed(2) + "元/度）";
    }

    // 充电桩卡片（带手机 H5 与二维码入口）
    const cEl = document.getElementById("chargerList");
    if (!data.chargers.length) {
      cEl.innerHTML = '<div class="muted">当前场站 (' + currentOrgId + ') 暂无连接设备。可使用 ORG_ID=' + currentOrgId + ' 启动群控模拟器接入。</div>';
    } else {
      cEl.innerHTML = data.chargers.map(cp => {
        const conn1 = cp.connectors && cp.connectors[1] ? cp.connectors[1].status : "Unknown";
        const h5Url = "/m/pay/" + encodeURIComponent(cp.chargePointId) + "?orgId=" + encodeURIComponent(currentOrgId);
        return '<div style="border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:10px;">' +
          '<div class="row" style="justify-content:space-between;margin-bottom:8px;">' +
            '<strong>' + cp.chargePointId + '</strong>' +
            '<span>' + (cp.online ? '<span class="pill pill-ok">在线</span>' : '<span class="pill pill-err">离线</span>') + ' <span class="pill pill-blue">' + conn1 + '</span></span>' +
          '</div>' +
          '<div class="row">' +
            '<a class="btn btn-green btn-sm" href="' + h5Url + '" target="_blank">📱 打开扫码 H5</a>' +
            '<button class="btn btn-outline btn-sm" onclick="openQrModal(\\'' + cp.chargePointId + '\\')">二维码</button>' +
            '<button class="btn btn-sm" onclick="prepay(\\'' + cp.chargePointId + '\\', 10)">后台直测 ¥10</button>' +
            '<button class="btn btn-outline btn-sm" onclick="prepay(\\'' + cp.chargePointId + '\\', 50)">¥50</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }

    // 订单表
    const oEl = document.getElementById("orderRows");
    if (!data.orders.length) {
      oEl.innerHTML = '<tr><td colspan="5" class="muted">点击左侧「📱 打开扫码 H5」体验完整车主扫码支付流程</td></tr>';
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

    // 未识别刷卡
    const sEl = document.getElementById("swipeList");
    if (!data.unrecognizedSwipes.length) {
      sEl.innerHTML = '<div class="muted">暂无未识别刷卡（在模拟器终端按 u 键模拟新员工贴门禁卡）</div>';
    } else {
      sEl.innerHTML = data.unrecognizedSwipes.map(sw =>
        '<div class="row" style="justify-content:space-between;background:#FFFBEB;padding:6px 10px;border-radius:6px;margin-bottom:6px;">' +
          '<span class="mono"><strong>' + sw.idTag + '</strong> (' + sw.chargePointId + ' · ' + sw.count + '次)</span>' +
          '<button class="btn btn-sm" onclick="claimSwipe(\\'' + sw.idTag + '\\')">一键认领入库</button>' +
        '</div>'
      ).join("");
    }

    // 白名单
    document.getElementById("tagRows").innerHTML = data.idTags.map(t =>
      '<tr><td class="mono">' + t.tagId + '</td><td>' + t.label + '</td><td><span class="pill pill-ok">生效中</span></td></tr>'
    ).join("");

    // 月度对账预览
    const st = data.settlement;
    const rateYuan = data.rules ? (data.rules.b2bUnitRateLi / 1000).toFixed(2) : "0.15";
    document.getElementById("settlementBox").innerHTML =
      '<div><strong>场站规模：</strong>' + st.chargerCount + ' 台 7kW 交流桩（月保底 <strong>' + fen(st.siteMinGuaranteeFen) + '</strong>，临界电量 <strong>' + st.thresholdKwh + ' 度</strong>）</div>' +
      '<div><strong>本月总电量：</strong>' + st.totalKwh.toFixed(3) + ' 度（按 ' + rateYuan + ' 元/度折算：' + fen(st.actualByEnergyFen) + '）</div>' +
      '<div><strong>本月最终应收：</strong><span style="font-size:18px;font-weight:700;color:var(--blue);">' + fen(st.payableFen) + '</span> ' +
      (st.triggeredMinimum ? '<span class="pill pill-warn">触发保底线</span>' : '<span class="pill pill-ok">按实结计费</span>') + '</div>';

    // 全量充电会话明细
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
  }

  refresh();
  setInterval(refresh, 2000);
</script>
</body>
</html>`;
}