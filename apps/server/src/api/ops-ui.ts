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
  header { background: var(--blue); color: #fff; padding: 14px 24px; display: flex; justify-content: space-between; align-items: center; }
  .brand { font-size: 18px; font-weight: 700; letter-spacing: 0.5px; display: flex; align-items: center; gap: 10px; }
  .badge { background: rgba(255,255,255,0.18); padding: 4px 10px; border-radius: 999px; font-size: 12px; }
  main { max-width: 1280px; margin: 20px auto; padding: 0 20px 40px; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 18px; }
  .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; box-shadow: 0 1px 2px rgba(0,0,0,0.03); }
  .kpi-title { font-size: 12px; color: var(--muted); margin-bottom: 6px; }
  .kpi-val { font-size: 24px; font-weight: 700; color: var(--blue); }
  .kpi-sub { font-size: 12px; color: var(--muted); margin-top: 4px; }
  .grid-2 { display: grid; grid-template-columns: 1fr 1.35fr; gap: 16px; margin-bottom: 16px; }
  h3 { margin: 0 0 12px; font-size: 15px; color: var(--blue); border-left: 3px solid var(--blue); padding-left: 8px; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 6px; border-bottom: 1px solid var(--border); }
  th { color: var(--muted); font-weight: 600; font-size: 12px; }
  .btn { background: var(--blue); color: #fff; border: none; border-radius: 6px; padding: 7px 12px; font-size: 12px; cursor: pointer; font-weight: 600; }
  .btn:hover { opacity: 0.9; }
  .btn-outline { background: var(--blue-light); color: var(--blue); }
  .btn-danger { background: var(--red); }
  .btn-sm { padding: 3px 8px; font-size: 11px; }
  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .pill-ok { background: #DCFCE7; color: #166534; }
  .pill-warn { background: #FEF3C7; color: #92400E; }
  .pill-err { background: #FEE2E2; color: #991B1B; }
  .pill-blue { background: var(--blue-light); color: var(--blue); }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  input { border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px; font-size: 13px; }
  .muted { color: var(--muted); font-size: 12px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
<header>
  <div class="brand">⚡ 东山优能 · DSUnit 商业运营中控台 <span class="badge">MVP 多租户原型</span></div>
  <div class="row">
    <span id="slotBadge" class="badge">当前时段加载中...</span>
    <a href="/" style="color:#fff;font-size:12px;text-decoration:underline;">切换 OCPP 抓包沙盒</a>
  </div>
</header>

<main>
  <div class="kpis">
    <div class="card"><div class="kpi-title">在线充电桩</div><div id="kpiOnline" class="kpi-val">0 / 0</div><div class="kpi-sub">租户: default-org</div></div>
    <div class="card"><div class="kpi-title">累计实测电量</div><div id="kpiKwh" class="kpi-val">0.00 kWh</div><div class="kpi-sub">含刷卡 + 扫码全部会话</div></div>
    <div class="card"><div class="kpi-title">B2B 月度应收 (10桩保底)</div><div id="kpiB2b" class="kpi-val">¥500.00</div><div id="kpiB2bSub" class="kpi-sub">未达 3,334 度阈值，触发保底</div></div>
    <div class="card"><div class="kpi-title">微信预付 / 退款笔数</div><div id="kpiOrders" class="kpi-val">0 / 0</div><div class="kpi-sub">3.00 元安全垫自动停机已启用</div></div>
  </div>

  <div class="grid-2">
    <div class="card">
      <h3>在线桩控与微信 JSAPI 扫码预付模拟</h3>
      <div id="chargerList" class="muted">等待 7kW 模拟器连接...</div>
    </div>

    <div class="card">
      <h3>微信 JSAPI 订单状态机 & 原路退款流水</h3>
      <table>
        <thead><tr><th>商户单号</th><th>状态</th><th>预付 / 实消(电+服)</th><th>退差</th><th>操作</th></tr></thead>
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
      <h3>梅州 B2B 全场打包月度账单模拟（50元/桩保底 · 超334度按0.15元）</h3>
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
      <a href="/api/sessions/export.csv?orgId=default-org" class="btn btn-outline" style="text-decoration:none;">导出对账 CSV</a>
    </div>
    <table>
      <thead><tr><th>会话ID</th><th>充电桩</th><th>来源 / 卡号</th><th>充电电量</th><th>开始 / 结束时间</th><th>状态</th></tr></thead>
      <tbody id="sessionRows"><tr><td colspan="6" class="muted">暂无充电会话</td></tr></tbody>
    </table>
  </div>
</main>

<script>
  const fen = (v) => "¥" + (Number(v || 0) / 100).toFixed(2);
  const periodName = { valley: "低谷", flat: "平段", peak: "高峰", super_peak: "尖峰" };

  async function prepay(cpId, yuan) {
    const res = await fetch("/api/ops/pay/prepay", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chargePointId: cpId, prepaidYuan: yuan })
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
      body: JSON.stringify({ rawTag, label })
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
      body: JSON.stringify({ rawTag, label })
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
    const res = await fetch("/api/ops/overview?chargerCount=" + cCount + "&extraKwh=" + extra);
    const data = await res.json();

    if (data.currentSlot) {
      const s = data.currentSlot;
      document.getElementById("slotBadge").textContent =
        "梅州48时段 #" + s.slot + " (" + (periodName[s.period] || s.period) + ") · 电费 " + (s.elecPriceLi/1000).toFixed(3) + " + 服务费 " + (s.svcPriceLi/1000).toFixed(2) + " 元/度";
    }

    const onlineCount = data.chargers.filter(c => c.online).length;
    document.getElementById("kpiOnline").textContent = onlineCount + " / " + data.chargers.length;
    document.getElementById("kpiKwh").textContent = data.settlement.totalKwh.toFixed(2) + " kWh";
    document.getElementById("kpiB2b").textContent = fen(data.settlement.payableFen);
    document.getElementById("kpiB2bSub").textContent = data.settlement.triggeredMinimum
      ? "未达 " + data.settlement.thresholdKwh + " 度，触发保底"
      : "已超阈值，按 0.15 元/度实结";
    document.getElementById("kpiOrders").textContent = data.orders.length + " / " + data.refunds.length;

    // 充电桩卡片
    const cEl = document.getElementById("chargerList");
    if (!data.chargers.length) {
      cEl.innerHTML = '<div class="muted">等待 7kW 模拟器连接 (npx tsx apps/server/src/simulator/meizhou-7kw-sim.ts)...</div>';
    } else {
      cEl.innerHTML = data.chargers.map(cp => {
        const conn1 = cp.connectors && cp.connectors[1] ? cp.connectors[1].status : "Unknown";
        return '<div style="border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:10px;">' +
          '<div class="row" style="justify-content:space-between;margin-bottom:8px;">' +
            '<strong>' + cp.chargePointId + '</strong>' +
            '<span>' + (cp.online ? '<span class="pill pill-ok">在线</span>' : '<span class="pill pill-err">离线</span>') + ' <span class="pill pill-blue">' + conn1 + '</span></span>' +
          '</div>' +
          '<div class="row">' +
            '<button class="btn" onclick="prepay(\\'' + cp.chargePointId + '\\', 10)">测试预付 ¥10 (极速触发3元停机)</button>' +
            '<button class="btn btn-outline" onclick="prepay(\\'' + cp.chargePointId + '\\', 20)">预付 ¥20</button>' +
            '<button class="btn btn-outline" onclick="prepay(\\'' + cp.chargePointId + '\\', 50)">预付 ¥50</button>' +
          '</div>' +
        '</div>';
      }).join("");
    }

    // 订单表
    const oEl = document.getElementById("orderRows");
    if (!data.orders.length) {
      oEl.innerHTML = '<tr><td colspan="5" class="muted">点击左侧「测试预付」发起一笔微信 JSAPI 模拟订单</td></tr>';
    } else {
      oEl.innerHTML = data.orders.map(o => {
        const remain = Math.max(0, o.prepaidFen - o.actualFen);
        let actionHtml = '<span class="muted">' + (o.stopReason || "-") + '</span>';
        if (o.status === "CHARGING") {
          actionHtml = '<button class="btn btn-danger" onclick="stopOrder(\\'' + o.outTradeNo + '\\')">停止</button>';
        } else if (o.status === "STOPPING" || o.status === "STALE_SESSION") {
          actionHtml = '<button class="btn btn-danger btn-sm" onclick="forceCloseOrder(\\'' + o.outTradeNo + '\\')">强制结单退差</button>';
        }
        return '<tr>' +
          '<td class="mono">' + o.outTradeNo + '<div class="muted">' + (o.totalEnergyWh/1000).toFixed(2) + ' kWh</div></td>' +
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
          '<button class="btn" onclick="claimSwipe(\\'' + sw.idTag + '\\')">一键认领入库</button>' +
        '</div>'
      ).join("");
    }

    // 白名单
    document.getElementById("tagRows").innerHTML = data.idTags.map(t =>
      '<tr><td class="mono">' + t.tagId + '</td><td>' + t.label + '</td><td><span class="pill pill-ok">生效中</span></td></tr>'
    ).join("");

    // 月度对账预览
    const st = data.settlement;
    document.getElementById("settlementBox").innerHTML =
      '<div><strong>场站规模：</strong>' + st.chargerCount + ' 台 7kW 交流桩（月保底 <strong>' + fen(st.siteMinGuaranteeFen) + '</strong>，临界电量 <strong>' + st.thresholdKwh + ' 度</strong>）</div>' +
      '<div><strong>本月总电量：</strong>' + st.totalKwh.toFixed(3) + ' 度（按 0.15 元/度折算：' + fen(st.actualByEnergyFen) + '）</div>' +
      '<div><strong>本月最终应收：</strong><span style="font-size:18px;font-weight:700;color:var(--blue);">' + fen(st.payableFen) + '</span> ' +
      (st.triggeredMinimum ? '<span class="pill pill-warn">触发保底线</span>' : '<span class="pill pill-ok">按实结计费</span>') + '</div>';

    // 全量充电会话明细（含 RFID 刷卡与微信扫码）
    const sessEl = document.getElementById("sessionRows");
    if (!data.sessions || !data.sessions.length) {
      sessEl.innerHTML = '<tr><td colspan="6" class="muted">暂无充电会话（模拟器按 r 键模拟 RFID 刷卡充电）</td></tr>';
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