export const DEBUG_CONSOLE_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>DSUnit v0.1 — OCPP 1.6J Sandbox &amp; Lite CSMS</title>
  <style>
    :root { --bg: #0f172a; --card: #1e293b; --border: #334155; --text: #f8fafc; --muted: #94a3b8; --accent: #38bdf8; --ok: #22c55e; --warn: #f59e0b; --err: #ef4444; }
    * { box-sizing: border-box; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }
    body { margin: 0; background: var(--bg); color: var(--text); padding: 20px; }
    header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid var(--border); padding-bottom: 12px; margin-bottom: 20px; gap: 12px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 20px; color: var(--accent); }
    .subtitle { color: var(--muted); font-size: 13px; margin-top: 4px; }
    .notice { margin-top: 8px; padding: 6px 10px; border-radius: 6px; font-size: 12px; background: rgba(245,158,11,0.14); border-left: 3px solid var(--warn); color: #fde68a; display: none; }
    .grid { display: grid; grid-template-columns: 390px 1fr; gap: 16px; }
    @media (max-width: 900px) { .grid { grid-template-columns: 1fr; } }
    .card { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 16px; margin-bottom: 16px; }
    .card h2 { margin: 0 0 12px 0; font-size: 15px; display: flex; justify-content: space-between; align-items: center; }
    .badge { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .online { background: rgba(34,197,94,0.18); color: var(--ok); }
    .offline { background: rgba(148,163,184,0.18); color: var(--muted); }
    .btn { background: #0284c7; color: white; border: none; border-radius: 6px; padding: 7px 11px; font-size: 12px; cursor: pointer; margin: 3px 4px 3px 0; text-decoration: none; }
    .btn:hover:not(:disabled) { background: #0369a1; }
    .btn-warn { background: #b45309; }
    .btn-warn:hover:not(:disabled) { background: #92400e; }
    .btn-danger { background: #b91c1c; }
    .btn-danger:hover:not(:disabled) { background: #991b1b; }
    .btn-ghost { background: transparent; border: 1px solid var(--border); color: var(--text); }
    .btn:disabled { opacity: 0.45; cursor: not-allowed; }
    .row { display: flex; gap: 8px; align-items: center; margin: 8px 0; flex-wrap: wrap; }
    input, select { background: var(--bg); color: var(--text); border: 1px solid var(--border); border-radius: 6px; padding: 6px 8px; font-size: 12px; }
    .trace-list { max-height: 540px; overflow-y: auto; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
    .trace { border: 1px solid var(--border); border-radius: 8px; padding: 10px; margin-bottom: 8px; background: #0b1220; }
    .trace-head { display: flex; justify-content: space-between; margin-bottom: 6px; font-weight: 600; }
    .in { color: #38bdf8; }
    .out { color: #a78bfa; }
    .issue { margin-top: 6px; padding: 6px 8px; border-radius: 6px; font-size: 11px; background: rgba(239,68,68,0.15); border-left: 3px solid var(--err); }
    .issue.warning { background: rgba(245,158,11,0.15); border-left-color: var(--warn); }
    pre { margin: 0; white-space: pre-wrap; word-break: break-all; color: #cbd5e1; }
    code { background: #0b1220; padding: 2px 6px; border-radius: 4px; font-size: 12px; color: #7dd3fc; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { text-align: left; padding: 6px; border-bottom: 1px solid var(--border); }
  </style>
</head>
<body>
  <header>
    <div>
      <h1>DSUnit v0.1 — OCPP 1.6J Sandbox &amp; Lite CSMS</h1>
      <div class="subtitle">Connect any OCPP 1.6J charger to <code id="wsUrl"></code></div>
      <div id="codespaceNotice" class="notice">
        Codespaces detected: right-click Port 3000 in the <strong>Ports</strong> tab and set <strong>Port Visibility &rarr; Public</strong> before connecting a physical charger.
      </div>
    </div>
    <div class="row">
      <a class="btn btn-ghost" href="/api/sessions/export.csv" target="_blank">Export Sessions CSV</a>
      <button class="btn btn-ghost" id="btnRefresh">Refresh</button>
    </div>
  </header>

  <div class="grid">
    <div>
      <div class="card">
        <h2>Chargers <span id="chargerCount" class="badge offline">0</span></h2>
        <div id="chargers">Loading...</div>
      </div>

      <div class="card">
        <h2>Recent Sessions</h2>
        <table>
          <thead><tr><th>Tx</th><th>Charger</th><th>Tag</th><th>kWh</th><th>Source</th></tr></thead>
          <tbody id="sessionsBody"></tbody>
        </table>
      </div>
    </div>

    <div class="card">
      <h2>
        Live OCPP 1.6J Inspector (SSE)
        <button class="btn btn-ghost" id="btnClear">Clear</button>
      </h2>
      <div id="traces" class="trace-list">Waiting for OCPP frames...</div>
    </div>
  </div>

  <script>
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    document.getElementById('wsUrl').textContent = proto + '//' + location.host + '/ocpp/1.6/default-org/MY-CHARGER-01';
    if (location.host.endsWith('.app.github.dev')) {
      document.getElementById('codespaceNotice').style.display = 'block';
    }

    const sliderLimits = {};
    let isDraggingSlider = false;

    async function api(path, opts) {
      const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
      return res.json();
    }

    async function sendCmd(orgId, cpId, action, payload) {
      const out = await api('/api/chargers/' + encodeURIComponent(orgId) + '/' + encodeURIComponent(cpId) + '/command', {
        method: 'POST',
        body: JSON.stringify({ action, payload })
      });
      if (out.error) alert(out.error);
      refreshPanels();
    }

    async function setLimit(orgId, cpId, amps) {
      const out = await api('/api/chargers/' + encodeURIComponent(orgId) + '/' + encodeURIComponent(cpId) + '/limit', {
        method: 'POST',
        body: JSON.stringify({ connectorId: 1, limitAmps: Number(amps) })
      });
      if (out.error) alert(out.error);
    }

    async function updateSettings(orgId, cpId, body) {
      await api('/api/chargers/' + encodeURIComponent(orgId) + '/' + encodeURIComponent(cpId) + '/settings', {
        method: 'PATCH',
        body: JSON.stringify(body)
      });
      refreshPanels();
    }

    function renderTrace(t) {
      const issuesHtml = (t.validationIssues || []).map(function(i) {
        return '<div class="issue ' + i.severity + '"><strong>[' + i.severity.toUpperCase() + '] ' + i.field + ':</strong> ' + i.message + '<br/><em>Fix: ' + i.remediation + '</em></div>';
      }).join('');
      const quirkHtml = t.quirkApplied ? ' <span class="badge online">Quirk: ' + t.quirkApplied + '</span>' : '';
      return '<div class="trace">' +
        '<div class="trace-head"><span class="' + (t.direction === 'inbound' ? 'in' : 'out') + '">' +
        (t.direction === 'inbound' ? '← IN ' : '→ OUT ') + t.messageType + ' · ' + t.action + quirkHtml +
        '</span><span style="color:#94a3b8">' + t.chargePointId + ' · ' + t.timestamp.slice(11, 19) + '</span></div>' +
        '<pre>' + JSON.stringify(t.payload, null, 2) + '</pre>' + issuesHtml + '</div>';
    }

    async function refreshPanels() {
      const [chargers, sessions] = await Promise.all([
        api('/api/chargers'),
        api('/api/sessions')
      ]);

      document.getElementById('chargerCount').textContent = chargers.length;
      document.getElementById('chargerCount').className = 'badge ' + (chargers.some(function(c) { return c.online; }) ? 'online' : 'offline');

      if (!isDraggingSlider) {
        const cEl = document.getElementById('chargers');
        if (!chargers.length) {
          cEl.innerHTML = 'No chargers yet. Run <code>pnpm --filter @dsunit/server sim</code> to test.';
        } else {
          cEl.innerHTML = chargers.map(function(c) {
            const c1 = c.connectors && c.connectors[1] ? c.connectors[1].status : 'Unknown';
            const cKey = c.organizationId + '::' + c.chargePointId;
            const savedLimit = sliderLimits[cKey] || 16;
            const activeSession = sessions.find(function(s) {
              return s.organizationId === c.organizationId && s.chargePointId === c.chargePointId && !s.stoppedAt;
            });
            const stopBtnHtml = activeSession
              ? '<button class="btn btn-danger" data-act="stop" data-tx="' + activeSession.transactionId + '">Remote Stop (#' + activeSession.transactionId + ')</button>'
              : '<button class="btn btn-ghost" disabled>Remote Stop</button>';

            return '<div class="charger-item" data-org="' + c.organizationId + '" data-cp="' + c.chargePointId + '" style="border:1px solid #334155;border-radius:8px;padding:10px;margin-bottom:10px">' +
              '<div class="row" style="justify-content:space-between"><strong>' + c.chargePointId + '</strong>' +
              '<span class="badge ' + (c.online ? 'online' : 'offline') + '">' + (c.online ? 'ONLINE' : 'OFFLINE') + '</span></div>' +
              '<div class="subtitle">' + (c.vendor || 'Unknown OEM') + ' ' + (c.model || '') + ' · Connector #1: <strong>' + c1 + '</strong></div>' +
              '<div class="row">' +
                '<button class="btn" data-act="start">Remote Start</button>' +
                stopBtnHtml +
                '<button class="btn btn-warn" data-act="config">GetConfig</button>' +
                '<button class="btn btn-ghost" data-act="unlock">Unlock</button>' +
                '<button class="btn btn-danger" data-act="reset">Soft Reset</button>' +
              '</div>' +
              '<div class="row"><label style="font-size:12px">Current Limit (A):</label>' +
                '<input type="range" min="6" max="32" value="' + savedLimit + '" data-act="limit" /><span>' + savedLimit + 'A</span>' +
              '</div>' +
              '<div class="row"><label style="font-size:12px">Auth:</label>' +
                '<select data-act="auth">' +
                  '<option value="whitelist"' + (c.authMode === 'whitelist' ? ' selected' : '') + '>Whitelist</option>' +
                  '<option value="free"' + (c.authMode === 'free' ? ' selected' : '') + '>Free Vending</option>' +
                  '<option value="tap_to_add"' + (c.authMode === 'tap_to_add' ? ' selected' : '') + '>Tap-to-Add</option>' +
                '</select>' +
                '<button class="btn btn-ghost" data-act="chaos" data-val="' + (!c.chaosConfig.forceReject) + '">Chaos Reject: ' + (c.chaosConfig.forceReject ? 'ON' : 'OFF') + '</button>' +
              '</div>' +
            '</div>';
          }).join('');
        }
      }

      document.getElementById('sessionsBody').innerHTML = sessions.slice(0, 10).map(function(s) {
        const kwh = (((s.meterStopWh ?? s.lastMeterWh) - s.meterStartWh) / 1000).toFixed(3);
        return '<tr><td>#' + s.transactionId + '</td><td>' + s.chargePointId + '</td><td>' + s.idTag + '</td><td>' + kwh + '</td><td>' + s.triggerSource + '</td></tr>';
      }).join('') || '<tr><td colspan="5" style="color:#94a3b8">No sessions recorded</td></tr>';
    }

    async function refreshAll() {
      await refreshPanels();
      const traces = await api('/api/traces?limit=50');
      document.getElementById('traces').innerHTML = traces.map(renderTrace).join('') || 'Waiting for OCPP frames...';
    }

    document.getElementById('chargers').addEventListener('pointerdown', function(e) {
      if (e.target.dataset && e.target.dataset.act === 'limit') {
        isDraggingSlider = true;
      }
    });

    window.addEventListener('pointerup', function() {
      isDraggingSlider = false;
    });

    document.getElementById('chargers').addEventListener('click', function(e) {
      const btn = e.target.closest('[data-act]');
      if (!btn || btn.tagName !== 'BUTTON') return;
      const box = btn.closest('.charger-item');
      const org = box.dataset.org;
      const cp = box.dataset.cp;
      const act = btn.dataset.act;
      if (act === 'start') sendCmd(org, cp, 'RemoteStartTransaction', { connectorId: 1, idTag: 'DEADBEEF01' });
      if (act === 'stop') sendCmd(org, cp, 'RemoteStopTransaction', { transactionId: Number(btn.dataset.tx) });
      if (act === 'config') sendCmd(org, cp, 'GetConfiguration', {});
      if (act === 'unlock') sendCmd(org, cp, 'UnlockConnector', { connectorId: 1 });
      if (act === 'reset') sendCmd(org, cp, 'Reset', { type: 'Soft' });
      if (act === 'chaos') updateSettings(org, cp, { chaosConfig: { forceReject: btn.dataset.val === 'true' } });
    });

    document.getElementById('chargers').addEventListener('input', function(e) {
      if (e.target.dataset.act === 'limit') {
        const box = e.target.closest('.charger-item');
        if (box) sliderLimits[box.dataset.org + '::' + box.dataset.cp] = Number(e.target.value);
        e.target.nextElementSibling.textContent = e.target.value + 'A';
      }
    });

    document.getElementById('chargers').addEventListener('change', function(e) {
      const box = e.target.closest('.charger-item');
      if (!box) return;
      if (e.target.dataset.act === 'limit') {
        isDraggingSlider = false;
        sliderLimits[box.dataset.org + '::' + box.dataset.cp] = Number(e.target.value);
        setLimit(box.dataset.org, box.dataset.cp, e.target.value);
      }
      if (e.target.dataset.act === 'auth') updateSettings(box.dataset.org, box.dataset.cp, { authMode: e.target.value });
    });

    document.getElementById('btnRefresh').addEventListener('click', refreshAll);
    document.getElementById('btnClear').addEventListener('click', async function() {
      await api('/api/traces', { method: 'DELETE' });
      document.getElementById('traces').innerHTML = '';
    });

    const evtSource = new EventSource('/api/traces/stream');
    evtSource.addEventListener('trace', function(e) {
      const t = JSON.parse(e.data);
      const el = document.getElementById('traces');
      if (el.textContent === 'Waiting for OCPP frames...') el.innerHTML = '';
      el.insertAdjacentHTML('afterbegin', renderTrace(t));
      refreshPanels();
    });

    refreshAll();
  </script>
</body>
</html>`;
