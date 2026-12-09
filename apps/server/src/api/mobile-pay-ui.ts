export interface MobilePayPageParams {
  orgId: string;
  siteName: string;
  cpId: string;
  cspNonce?: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function renderMobilePayHtml(params: MobilePayPageParams): string {
  const safeOrgId = encodeURIComponent(params.orgId);
  const safeCpId = encodeURIComponent(params.cpId);
  const htmlCpId = escapeHtml(params.cpId);
  const htmlSiteName = escapeHtml(params.siteName);
  const nonceAttr = params.cspNonce ? ` nonce="${escapeHtml(params.cspNonce)}"` : "";

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>东山优能 · 微信扫码充电</title>
<style>
  :root { --blue: #1B4D89; --blue-dark: #133A68; --blue-light: #EEF4FA; --wx-green: #07C160; --bg: #F3F6FA; --card: #FFFFFF; --text: #1E293B; --muted: #64748B; --border: #E2E8F0; --red: #DC2626; --amber: #D97706; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif; -webkit-tap-highlight-color: transparent; }
  body { margin: 0; background: var(--bg); color: var(--text); display: flex; justify-content: center; min-height: 100vh; }
  :where(a, button):focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
  .shell { width: 100%; max-width: 440px; min-height: 100vh; background: var(--bg); display: flex; flex-direction: column; padding-bottom: 28px; }
  .hero { background: linear-gradient(150deg, var(--blue) 0%, var(--blue-dark) 100%); color: #fff; padding: 20px 18px 28px; border-bottom-left-radius: 20px; border-bottom-right-radius: 20px; }
  .brand-row { display: flex; justify-content: space-between; align-items: center; margin-bottom: 14px; }
  .brand-name { font-size: 16px; font-weight: 700; letter-spacing: 0.4px; }
  .status-pill { font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; background: rgba(255,255,255,0.2); }
  .status-ok { background: #DCFCE7; color: #166534; }
  .status-busy { background: #FEF3C7; color: #92400E; }
  .status-off { background: #FEE2E2; color: #991B1B; }
  .cp-title { margin: 0; font-size: 22px; font-weight: 800; letter-spacing: 0.5px; }
  .cp-sub { font-size: 12px; opacity: 0.85; margin-top: 4px; }
  .content { padding: 0 14px; margin-top: -16px; flex: 1; }
  .card { background: var(--card); border-radius: 14px; padding: 16px; margin-bottom: 12px; box-shadow: 0 2px 8px rgba(15,23,42,0.05); border: 1px solid rgba(226,232,240,0.8); }
  .card-title { font-size: 13px; font-weight: 700; color: var(--blue); margin-bottom: 10px; display: flex; justify-content: space-between; align-items: center; }
  .price-main { display: flex; align-items: baseline; gap: 6px; }
  .price-num { font-size: 28px; font-weight: 800; color: var(--blue); font-variant-numeric: tabular-nums; }
  .price-unit { font-size: 12px; color: var(--muted); }
  .price-split { font-size: 12px; color: var(--muted); margin-top: 6px; display: flex; justify-content: space-between; font-variant-numeric: tabular-nums; }
  .tag-period { font-size: 11px; font-weight: 700; padding: 2px 8px; border-radius: 999px; background: var(--blue-light); color: var(--blue); }
  .amt-grid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 10px; margin: 10px 0 14px; }
  .amt-btn { width: 100%; border: 1.5px solid var(--border); background: #fff; border-radius: 10px; padding: 12px 10px; text-align: center; cursor: pointer; transition: border-color 0.12s, background-color 0.12s; font: inherit; }
  .amt-btn.active { border-color: var(--blue); background: var(--blue-light); }
  .amt-val { font-size: 18px; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; }
  .amt-btn.active .amt-val { color: var(--blue); }
  .amt-desc { font-size: 11px; color: var(--muted); margin-top: 3px; }
  .notice { background: #F8FAFC; border-radius: 8px; padding: 10px 12px; font-size: 12px; color: var(--muted); line-height: 1.6; margin-bottom: 14px; }
  .btn-pay { width: 100%; border: none; border-radius: 12px; padding: 14px; font-size: 16px; font-weight: 700; color: #fff; background: var(--wx-green); cursor: pointer; box-shadow: 0 4px 12px rgba(7,193,96,0.28); }
  .btn-pay:disabled { background: #94A3B8; box-shadow: none; cursor: not-allowed; }
  .btn-stop { width: 100%; border: none; border-radius: 12px; padding: 14px; font-size: 15px; font-weight: 700; color: #fff; background: var(--red); cursor: pointer; }
  .btn-primary { width: 100%; border: none; border-radius: 12px; padding: 13px; font-size: 15px; font-weight: 700; color: #fff; background: var(--blue); cursor: pointer; }
  .gauge { text-align: center; padding: 14px 0 10px; }
  .gauge-ring { width: 148px; height: 148px; margin: 0 auto 12px; border-radius: 50%; background: radial-gradient(circle at center, #fff 58%, transparent 59%), conic-gradient(var(--blue) 0deg, #3B82F6 240deg, #E2E8F0 240deg); display: flex; flex-direction: column; align-items: center; justify-content: center; box-shadow: 0 4px 14px rgba(27,77,137,0.14); }
  .gauge-kwh { font-size: 26px; font-weight: 800; color: var(--blue); font-variant-numeric: tabular-nums; }
  .gauge-lbl { font-size: 11px; color: var(--muted); margin-top: 2px; }
  .metrics { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 12px 0 16px; text-align: center; }
  .metric-box { background: var(--bg); border-radius: 10px; padding: 10px 6px; }
  .metric-v { font-size: 15px; font-weight: 800; color: var(--text); font-variant-numeric: tabular-nums; }
  .metric-k { font-size: 11px; color: var(--muted); margin-top: 3px; }
  .receipt-row { display: flex; justify-content: space-between; padding: 8px 0; border-bottom: 1px dashed var(--border); font-size: 13px; font-variant-numeric: tabular-nums; }
  .receipt-row:last-child { border-bottom: none; }
  .hidden { display: none !important; }
  .footer { text-align: center; font-size: 11px; color: var(--muted); margin-top: 10px; padding: 0 16px; }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
<div class="shell">
  <header class="hero">
    <div class="brand-row">
      <div class="brand-name">⚡ 东山优能 · 扫码充电</div>
      <div id="statusPill" role="status" aria-live="polite" class="status-pill">连接中...</div>
    </div>
    <h1 id="cpTitle" class="cp-title">${htmlCpId}</h1>
    <div id="cpSub" class="cp-sub">${htmlSiteName} · 7kW 交流慢充 · 1号枪</div>
  </header>

  <main class="content">
    <!-- 实时电价卡 -->
    <section class="card">
      <div class="card-title">
        <span>当前计费标准</span>
        <span id="periodTag" class="tag-period">加载中</span>
      </div>
      <div class="price-main">
        <span id="totalPrice" class="price-num">¥0.000</span>
        <span class="price-unit">元 / 度</span>
      </div>
      <div class="price-split">
        <span id="priceBreakdown">电费 ¥0.000 + 服务费 ¥0.00</span>
        <span id="tariffVer">v1</span>
      </div>
    </section>

    <!-- 视图 1: 选择预付金额 -->
    <section id="viewIdle" class="card">
      <div class="card-title"><span>选择微信预付金额（多退少补）</span></div>
      <div class="amt-grid" role="group" aria-label="选择预付金额">
        <button type="button" class="amt-btn active" data-amt="10" aria-pressed="true">
          <div class="amt-val">¥10</div>
          <div class="amt-desc">演示极速触发安全垫</div>
        </button>
        <button type="button" class="amt-btn" data-amt="20" aria-pressed="false">
          <div class="amt-val">¥20</div>
          <div class="amt-desc">临时补电约 20 度</div>
        </button>
        <button type="button" class="amt-btn" data-amt="50" aria-pressed="false">
          <div class="amt-val">¥50</div>
          <div class="amt-desc">推荐 · 日常充满</div>
        </button>
        <button type="button" class="amt-btn" data-amt="100" aria-pressed="false">
          <div class="amt-val">¥100</div>
          <div class="amt-desc">大电池安心充</div>
        </button>
      </div>
      <div id="bufferNotice" class="notice">
        · 微信 JSAPI 预付直充，无需充值余额沉淀<br/>
        · 剩余预付款低于 <strong id="bufferAmt">¥3.00</strong> 自动停机防欠费<br/>
        · 拔枪或手动结束后，未用金额原路秒退微信零钱
      </div>
      <button type="button" id="btnPay" class="btn-pay">微信支付 ¥10.00 并启动充电</button>
    </section>

    <!-- 视图 2: 正在充电中 -->
    <section id="viewCharging" class="card hidden">
      <div class="card-title">
        <span id="chargeStateTitle" role="status" aria-live="polite">正在安全充电中...</span>
        <span id="chargeOrderNo" class="mono" style="font-size:11px;color:var(--muted);">-</span>
      </div>
      <div class="gauge">
        <div class="gauge-ring">
          <div id="liveKwh" class="gauge-kwh">0.00</div>
          <div class="gauge-lbl">已充电量 (kWh)</div>
        </div>
        <div style="font-size:12px;color:var(--muted);">实时功率 <strong>7.0 kW</strong> · 按 48 时段精确切片计费</div>
      </div>
      <div class="metrics">
        <div class="metric-box">
          <div id="liveActual" class="metric-v" style="color:var(--blue);">¥0.00</div>
          <div class="metric-k">当前已消费</div>
        </div>
        <div class="metric-box">
          <div id="liveRemain" class="metric-v" style="color:var(--wx-green);">¥0.00</div>
          <div class="metric-k">预付剩余</div>
        </div>
        <div class="metric-box">
          <div id="liveSplit" class="metric-v" style="font-size:12px;">0+0</div>
          <div class="metric-k">电费+服务费</div>
        </div>
      </div>
      <button type="button" id="btnStop" class="btn-stop">结束充电并原路退差</button>
    </section>

    <!-- 视图 3: 结单与原路退差电子回执 -->
    <section id="viewReceipt" class="card hidden">
      <div style="text-align:center;padding:8px 0 14px;">
        <div aria-hidden="true" style="font-size:34px;margin-bottom:4px;">✅</div>
        <div id="receiptTitle" role="status" aria-live="polite" style="font-size:17px;font-weight:800;color:var(--blue);">充电完成 · 余款已原路退回</div>
        <div id="receiptSub" style="font-size:12px;color:var(--muted);margin-top:4px;">微信零钱原路退款已到账</div>
      </div>
      <div style="background:#F8FAFC;border-radius:10px;padding:10px 14px;margin-bottom:14px;">
        <div class="receipt-row"><span>本次充电电量</span><strong id="rcKwh">0.00 kWh</strong></div>
        <div class="receipt-row"><span>电费 / 服务费</span><span id="rcSplit">¥0.00 / ¥0.00</span></div>
        <div class="receipt-row"><span>实付总费用</span><strong id="rcActual">¥0.00</strong></div>
        <div class="receipt-row"><span>微信预付金额</span><span id="rcPrepaid">¥0.00</span></div>
        <div class="receipt-row"><span>原路退回微信零钱</span><strong id="rcRefund" style="color:var(--wx-green);font-size:16px;">¥0.00</strong></div>
        <div class="receipt-row"><span>结束原因</span><span id="rcReason">-</span></div>
        <div class="receipt-row"><span>商户单号</span><span id="rcOrderNo" class="mono">-</span></div>
      </div>
      <button type="button" id="btnReset" class="btn-primary">再次充电</button>
    </section>
  </main>

  <footer class="footer">
    东山优能 · DSUnit 开源充电运营引擎提供技术支持<br/>
    <a href="/ops" style="color:var(--blue);text-decoration:none;">返回运营中控台</a>
  </footer>
</div>

<script${nonceAttr}>
  const ORG_ID = decodeURIComponent("${safeOrgId}");
  const CP_ID = decodeURIComponent("${safeCpId}");
  const periodName = { valley: "低谷时段", flat: "平段电价", peak: "高峰时段", super_peak: "尖峰时段" };
  const reasonMap = {
    LOW_BALANCE_AUTO_STOP: "余额触及安全垫自动停机",
    USER_MANUAL_STOP: "车主手动结束充电",
    FORCE_CLOSED_BY_OPS: "后台协助结单退差",
    START_TIMEOUT_45S: "启桩超时自动全额退款",
    Normal: "充电正常结束"
  };

  let selectedAmt = 10;
  let trackedOrderNo = null;
  let trackedDriverToken = null;
  let dismissedOrderNo = null;
  let chargerOnline = false;
  let chargerBlockedReason = "";

  const fen = (v) => "¥" + (Number(v || 0) / 100).toFixed(2);

  function selectAmt(amt) {
    selectedAmt = amt;
    document.querySelectorAll(".amt-btn").forEach(el => {
      const isSelected = Number(el.dataset.amt) === amt;
      el.classList.toggle("active", isSelected);
      el.setAttribute("aria-pressed", String(isSelected));
    });
    updatePayButton();
  }

  function updatePayButton() {
    const btn = document.getElementById("btnPay");
    if (!chargerOnline) {
      btn.disabled = true;
      btn.textContent = "充电桩当前离线，暂不可启动";
    } else if (chargerBlockedReason) {
      btn.disabled = true;
      btn.textContent = chargerBlockedReason;
    } else {
      btn.disabled = false;
      btn.textContent = "微信支付 ¥" + selectedAmt.toFixed(2) + " 并启动充电";
    }
  }

  function showView(name) {
    document.getElementById("viewIdle").classList.toggle("hidden", name !== "idle");
    document.getElementById("viewCharging").classList.toggle("hidden", name !== "charging");
    document.getElementById("viewReceipt").classList.toggle("hidden", name !== "receipt");
  }

  async function startPay() {
    const btn = document.getElementById("btnPay");
    btn.disabled = true;
    btn.textContent = "正在拉起微信支付并启桩...";
    try {
      const res = await fetch("/api/ops/pay/prepay", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ organizationId: ORG_ID, chargePointId: CP_ID, prepaidYuan: selectedAmt })
      });
      const data = await res.json();
      if (data.order) {
        trackedOrderNo = data.order.outTradeNo;
        if (data.driverToken) trackedDriverToken = data.driverToken;
        dismissedOrderNo = null;
      }
      if (!data.ok) {
        alert("启桩失败（系统已自动全额原路退款）：" + data.error);
      }
    } catch (e) {
      alert("网络请求失败，请稍后重试");
    }
    pollState();
  }

  async function stopCharge() {
    if (!trackedOrderNo) return;
    const btn = document.getElementById("btnStop");
    btn.disabled = true;
    btn.textContent = "正在通知充电桩停机并核算退款...";
    try {
      const res = await fetch("/api/ops/pay/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          outTradeNo: trackedOrderNo,
          driverToken: trackedDriverToken
        })
      });
      const data = await res.json().catch(() => ({ ok: false, error: "响应异常" }));
      if (!res.ok || !data.ok) {
        alert("停止充电请求失败：" + (data.error || res.status));
        btn.disabled = false;
        btn.textContent = "结束充电并原路退差";
      }
    } catch (e) {
      alert("网络请求失败，请稍后重试");
      btn.disabled = false;
      btn.textContent = "结束充电并原路退差";
    }
    pollState();
  }

  function resetToIdle() {
    dismissedOrderNo = trackedOrderNo;
    trackedOrderNo = null;
    trackedDriverToken = null;
    showView("idle");
    updatePayButton();
  }

  async function pollState() {
    try {
      const url = "/api/mobile/charger-state?orgId=" + encodeURIComponent(ORG_ID) +
        "&cpId=" + encodeURIComponent(CP_ID) +
        (trackedOrderNo ? "&orderNo=" + encodeURIComponent(trackedOrderNo) : "") +
        (trackedDriverToken ? "&driverToken=" + encodeURIComponent(trackedDriverToken) : "");
      const res = await fetch(url);
      const data = await res.json();

      chargerOnline = Boolean(data.charger && data.charger.online);
      const connectors = (data.charger && data.charger.connectors) || {};
      const conn0Status = connectors[0] ? connectors[0].status : undefined;
      const conn1Status = connectors[1] ? connectors[1].status : "Unknown";
      const isFaulted = conn0Status === "Faulted" || conn1Status === "Faulted";
      const isUnavailable = conn0Status === "Unavailable" || conn1Status === "Unavailable";

      const pill = document.getElementById("statusPill");
      chargerBlockedReason = "";
      if (!chargerOnline) {
        pill.textContent = "设备离线";
        pill.className = "status-pill status-off";
      } else if (isFaulted) {
        pill.textContent = "设备故障";
        pill.className = "status-pill status-off";
        chargerBlockedReason = "设备故障暂不可用";
      } else if (isUnavailable) {
        pill.textContent = "维护中";
        pill.className = "status-pill status-busy";
        chargerBlockedReason = "设备维护中暂不可用";
      } else if (conn1Status === "Charging") {
        pill.textContent = "充电中";
        pill.className = "status-pill status-busy";
      } else {
        pill.textContent = "空闲可充";
        pill.className = "status-pill status-ok";
      }

      if (data.currentSlot) {
        const s = data.currentSlot;
        const total = ((s.elecPriceLi + s.svcPriceLi) / 1000).toFixed(3);
        document.getElementById("totalPrice").textContent = "¥" + total;
        document.getElementById("priceBreakdown").textContent =
          "电费 ¥" + (s.elecPriceLi / 1000).toFixed(3) + " + 服务费 ¥" + (s.svcPriceLi / 1000).toFixed(2);
        document.getElementById("periodTag").textContent = periodName[s.period] || s.period;
        document.getElementById("tariffVer").textContent = "费率 v" + (data.tariffVersion || 1);
      }

      if (data.safetyBufferFen !== undefined) {
        const bufferEl = document.getElementById("bufferAmt");
        if (bufferEl) bufferEl.textContent = fen(data.safetyBufferFen);
      }

      const order = data.activeOrder;
      if (order && order.outTradeNo !== dismissedOrderNo) {
        trackedOrderNo = order.outTradeNo;
        const isDone = order.status === "COMPLETED" || order.status === "REFUNDING" || order.status === "START_FAILED";

        if (isDone) {
          showView("receipt");
          document.getElementById("receiptTitle").textContent =
            order.status === "REFUNDING" ? "正在原路退款至微信零钱..." : "充电完成 · 余款已原路退回";
          document.getElementById("receiptSub").textContent =
            order.status === "REFUNDING" ? "微信支付退款处理中，约 1 秒到账" : "微信零钱原路退款已到账";
          document.getElementById("rcKwh").textContent = (order.totalEnergyWh / 1000).toFixed(2) + " kWh";
          document.getElementById("rcSplit").textContent = fen(order.elecFeeFen) + " / " + fen(order.svcFeeFen);
          document.getElementById("rcActual").textContent = fen(order.actualFen);
          document.getElementById("rcPrepaid").textContent = fen(order.prepaidFen);
          document.getElementById("rcRefund").textContent = fen(order.refundFen);
          document.getElementById("rcReason").textContent = reasonMap[order.stopReason] || order.stopReason || "充电结束";
          document.getElementById("rcOrderNo").textContent = order.outTradeNo;
        } else {
          showView("charging");
          const remain = Math.max(0, order.prepaidFen - order.actualFen);
          document.getElementById("chargeOrderNo").textContent = order.outTradeNo;
          document.getElementById("chargeStateTitle").textContent =
            order.status === "STOPPING" ? "正在停机核算中..." :
            order.status === "STARTING" ? "正在唤醒充电桩..." : "正在安全充电中...";
          document.getElementById("liveKwh").textContent = (order.totalEnergyWh / 1000).toFixed(2);
          document.getElementById("liveActual").textContent = fen(order.actualFen);
          document.getElementById("liveRemain").textContent = fen(remain);
          document.getElementById("liveSplit").textContent = fen(order.elecFeeFen) + "+" + fen(order.svcFeeFen);

          const stopBtn = document.getElementById("btnStop");
          stopBtn.disabled = order.status !== "CHARGING";
          stopBtn.textContent = order.status === "STOPPING" ? "正在停机并退差..." : "结束充电并原路退差";
        }
      } else {
        showView("idle");
        updatePayButton();
      }
    } catch {
      // keep retrying
    }
  }

  document.querySelectorAll(".amt-btn").forEach((el) => {
    el.addEventListener("click", () => selectAmt(Number(el.dataset.amt || 10)));
  });
  document.getElementById("btnPay").addEventListener("click", startPay);
  document.getElementById("btnStop").addEventListener("click", stopCharge);
  document.getElementById("btnReset").addEventListener("click", resetToIdle);

  pollState();
  setInterval(pollState, 1500);
</script>
</body>
</html>`;
}