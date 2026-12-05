export function renderLoginHtml(): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>东山优能 · DSUnit 运营中控登录</title>
<style>
  :root { --blue: #1B4D89; --blue-dark: #133A68; --blue-light: #EEF4FA; --bg: #F3F6FA; --card: #FFFFFF; --text: #1E293B; --muted: #64748B; --border: #E2E8F0; --red: #DC2626; }
  * { box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Segoe UI", Roboto, sans-serif; }
  body { margin: 0; min-height: 100vh; background: linear-gradient(145deg, #0F2C52 0%, var(--blue) 52%, #2B6CB0 100%); display: flex; align-items: center; justify-content: center; padding: 20px; }
  .box { width: 100%; max-width: 420px; background: var(--card); border-radius: 16px; padding: 30px 28px; box-shadow: 0 20px 48px rgba(15, 23, 42, 0.32); }
  .logo-row { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
  .logo-icon { width: 38px; height: 38px; border-radius: 10px; background: var(--blue); color: #fff; display: flex; align-items: center; justify-content: center; font-size: 20px; font-weight: 800; }
  .title { font-size: 20px; font-weight: 800; color: var(--blue); }
  .subtitle { font-size: 13px; color: var(--muted); margin-bottom: 22px; }
  .field { margin-bottom: 14px; }
  .field label { display: block; font-size: 12px; font-weight: 600; color: var(--muted); margin-bottom: 6px; }
  .field input { width: 100%; border: 1.5px solid var(--border); border-radius: 8px; padding: 10px 12px; font-size: 14px; outline: none; transition: border-color 0.15s; }
  .field input:focus { border-color: var(--blue); }
  .btn-submit { width: 100%; border: none; border-radius: 10px; padding: 12px; font-size: 15px; font-weight: 700; color: #fff; background: var(--blue); cursor: pointer; margin-top: 6px; }
  .btn-submit:hover { background: var(--blue-dark); }
  .err { color: var(--red); font-size: 12px; min-height: 18px; margin-top: 8px; text-align: center; }
  .demo-panel { margin-top: 20px; padding-top: 16px; border-top: 1px dashed var(--border); }
  .demo-title { font-size: 12px; color: var(--muted); margin-bottom: 10px; font-weight: 600; }
  .demo-grid { display: grid; grid-template-columns: 1fr; gap: 8px; }
  .demo-btn { text-align: left; background: var(--blue-light); border: 1px solid #D6E4F5; border-radius: 8px; padding: 8px 12px; cursor: pointer; display: flex; justify-content: space-between; align-items: center; }
  .demo-btn:hover { background: #E1ECF8; }
  .demo-role { font-size: 13px; font-weight: 700; color: var(--blue); }
  .demo-acc { font-size: 11px; color: var(--muted); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
</style>
</head>
<body>
  <div class="box">
    <div class="logo-row">
      <div class="logo-icon">⚡</div>
      <div>
        <div class="title">东山优能 · DSUnit</div>
        <div style="font-size:11px;color:var(--muted);">多租户商业充电运营中控平台</div>
      </div>
    </div>
    <div class="subtitle">请使用运营账号或场站甲方账号登录</div>

    <form id="loginForm" onsubmit="handleLogin(event)">
      <div class="field">
        <label>账号</label>
        <input id="username" type="text" placeholder="请输入账号" autocomplete="username" required />
      </div>
      <div class="field">
        <label>密码</label>
        <input id="password" type="password" placeholder="请输入密码" autocomplete="current-password" required />
      </div>
      <button id="submitBtn" type="submit" class="btn-submit">登录运营中控台</button>
      <div id="errBox" class="err"></div>
    </form>

    <div class="demo-panel">
      <div class="demo-title">演示环境快捷填入（点击即填并登录）：</div>
      <div class="demo-grid">
        <button type="button" class="demo-btn" onclick="quickLogin('admin', 'dsunit2026')">
          <span class="demo-role">东山优能 · 总控管理员（全站视野）</span>
          <span class="demo-acc">admin</span>
        </button>
        <button type="button" class="demo-btn" onclick="quickLogin('pilot_mz', '123456')">
          <span class="demo-role">试点1号场 · 场站管理员</span>
          <span class="demo-acc">pilot_mz</span>
        </button>
        <button type="button" class="demo-btn" onclick="quickLogin('gov_mz', '123456')">
          <span class="demo-role">梅州某单位车棚 · B2B 甲方账号</span>
          <span class="demo-acc">gov_mz</span>
        </button>
        <button type="button" class="demo-btn" onclick="quickLogin('hotel_mz', '123456')">
          <span class="demo-role">客天下酒店停车场 · B2C 业主账号</span>
          <span class="demo-acc">hotel_mz</span>
        </button>
      </div>
    </div>
  </div>

<script>
  async function submitCredentials(username, password) {
    const errEl = document.getElementById("errBox");
    const btn = document.getElementById("submitBtn");
    errEl.textContent = "";
    btn.disabled = true;
    btn.textContent = "正在验证身份...";
    try {
      const res = await fetch("/api/ops/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await res.json();
      if (data.ok) {
        window.location.href = "/ops";
      } else {
        errEl.textContent = data.error || "账号或密码错误";
        btn.disabled = false;
        btn.textContent = "登录运营中控台";
      }
    } catch {
      errEl.textContent = "网络请求失败，请检查后端服务";
      btn.disabled = false;
      btn.textContent = "登录运营中控台";
    }
  }

  function handleLogin(e) {
    e.preventDefault();
    const u = document.getElementById("username").value.trim();
    const p = document.getElementById("password").value;
    submitCredentials(u, p);
  }

  function quickLogin(u, p) {
    document.getElementById("username").value = u;
    document.getElementById("password").value = p;
    submitCredentials(u, p);
  }
</script>
</body>
</html>`;
}