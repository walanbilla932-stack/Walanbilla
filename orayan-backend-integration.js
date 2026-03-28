// ═══════════════════════════════════════════════════════════════
// ORAYAN BACKEND INTEGRATION
// Paste this <script> block just before </body> in your HTML file
// ═══════════════════════════════════════════════════════════════

const OrayanBackend = (() => {
  // ── Config ──────────────────────────────────────────────────
  // Change this to your Northflank domain after deploy
  const BASE_URL = window.location.origin;
  const WS_BASE  = BASE_URL.replace(/^http/, 'ws');
  let _token = localStorage.getItem('orayan_token') || null;

  const headers = () => ({
    'Content-Type': 'application/json',
    ..._token ? { Authorization: `Bearer ${_token}` } : {}
  });

  const api = async (method, path, body) => {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: headers(),
      body: body ? JSON.stringify(body) : undefined
    });
    if (!res.ok) throw new Error((await res.json()).error || res.statusText);
    return res.json();
  };

  // ── Auth ────────────────────────────────────────────────────
  const login = async (username, password) => {
    const data = await api('POST', '/api/auth/login', { username, password });
    _token = data.token;
    localStorage.setItem('orayan_token', _token);
    return data;
  };

  const register = async (username, password) => {
    const data = await api('POST', '/api/auth/register', { username, password });
    _token = data.token;
    localStorage.setItem('orayan_token', _token);
    return data;
  };

  const logout = () => {
    _token = null;
    localStorage.removeItem('orayan_token');
  };

  const isLoggedIn = () => !!_token;

  // ── Settings ────────────────────────────────────────────────
  const saveSettings = (settings) => api('POST', '/api/settings', settings);
  const loadSettings = ()           => api('GET',  '/api/settings');

  // ── Alert History ───────────────────────────────────────────
  const saveAlert = (alert) => api('POST', '/api/alerts', alert);
  const loadAlerts = (limit = 200) => api('GET', `/api/alerts?limit=${limit}`);
  const clearAlerts = () => api('DELETE', '/api/alerts');

  // ── Binance REST Proxy ──────────────────────────────────────
  // Usage: OrayanBackend.binance('fapi/v1/klines', { symbol: 'BTCUSDT', interval: '5m', limit: 500 })
  const binance = async (endpoint, params = {}) => {
    const qs = new URLSearchParams(params).toString();
    const res = await fetch(`${BASE_URL}/api/binance/${endpoint}${qs ? '?' + qs : ''}`);
    if (!res.ok) throw new Error('Binance proxy error');
    return res.json();
  };

  // ── WebSocket Relay ─────────────────────────────────────────
  // Usage: OrayanBackend.connectStream('btcusdt@kline_5m/ethusdt@kline_5m', onMessage)
  let _relayWs = null;
  const connectStream = (streams, onMessage, onStatus) => {
    if (_relayWs) _relayWs.close();
    const url = `${WS_BASE}/ws/stream?streams=${encodeURIComponent(streams)}`;
    _relayWs = new WebSocket(url);

    _relayWs.onopen  = () => onStatus?.('connected');
    _relayWs.onclose = () => onStatus?.('disconnected');
    _relayWs.onerror = () => onStatus?.('error');
    _relayWs.onmessage = (e) => {
      try { onMessage(JSON.parse(e.data)); } catch {}
    };
    return _relayWs;
  };

  const disconnectStream = () => { _relayWs?.close(); _relayWs = null; };

  // ── Auth UI ─────────────────────────────────────────────────
  // Injects a minimal login modal if not authenticated
  const initAuthUI = (onSuccess) => {
    if (isLoggedIn()) { onSuccess?.(); return; }

    const modal = document.createElement('div');
    modal.innerHTML = `
      <div id="orayan-auth" style="
        position:fixed;inset:0;background:rgba(8,12,16,0.97);z-index:99999;
        display:flex;align-items:center;justify-content:center;
        font-family:'Rajdhani',sans-serif;">
        <div style="background:#0d1117;border:1px solid #1e2d3d;border-radius:6px;
          padding:32px;width:320px;display:flex;flex-direction:column;gap:16px;">
          <div style="font-family:'Orbitron',monospace;font-size:18px;color:#00d4ff;
            text-align:center;letter-spacing:3px;text-shadow:0 0 20px rgba(0,212,255,0.5)">
            ORAYAN
          </div>
          <div style="font-family:'Share Tech Mono',monospace;font-size:10px;
            color:#506070;text-align:center;letter-spacing:2px">SCALP HUNTER</div>
          <input id="au-user" placeholder="Username" style="
            background:#111820;border:1px solid #1e2d3d;color:#c9d8e8;
            padding:10px 14px;border-radius:3px;font-family:'Share Tech Mono',monospace;
            font-size:13px;outline:none;width:100%">
          <input id="au-pass" type="password" placeholder="Password" style="
            background:#111820;border:1px solid #1e2d3d;color:#c9d8e8;
            padding:10px 14px;border-radius:3px;font-family:'Share Tech Mono',monospace;
            font-size:13px;outline:none;width:100%">
          <div id="au-err" style="color:#ff3355;font-size:11px;
            font-family:'Share Tech Mono',monospace;min-height:14px;text-align:center"></div>
          <button id="au-login" style="
            background:rgba(0,255,136,0.08);border:1px solid #00cc66;color:#00ff88;
            padding:10px;border-radius:3px;cursor:pointer;font-family:'Orbitron',monospace;
            font-size:12px;letter-spacing:2px">LOGIN</button>
          <button id="au-reg" style="
            background:transparent;border:1px solid #1e2d3d;color:#506070;
            padding:8px;border-radius:3px;cursor:pointer;font-family:'Share Tech Mono',monospace;
            font-size:11px">Register new account</button>
        </div>
      </div>`;
    document.body.appendChild(modal);

    const errEl = document.getElementById('au-err');
    const doAuth = async (fn) => {
      errEl.textContent = '';
      const u = document.getElementById('au-user').value.trim();
      const p = document.getElementById('au-pass').value;
      if (!u || !p) { errEl.textContent = 'Enter username and password'; return; }
      try {
        await fn(u, p);
        modal.remove();
        onSuccess?.();
      } catch (e) { errEl.textContent = e.message; }
    };

    document.getElementById('au-login').onclick = () => doAuth(login);
    document.getElementById('au-reg').onclick   = () => doAuth(register);
    document.getElementById('au-pass').onkeydown = (e) => {
      if (e.key === 'Enter') doAuth(login);
    };
  };

  return {
    login, register, logout, isLoggedIn,
    saveSettings, loadSettings,
    saveAlert, loadAlerts, clearAlerts,
    binance,
    connectStream, disconnectStream,
    initAuthUI
  };
})();

// ── Auto-init: show login if not authenticated ──────────────────
// Remove or comment this out if you want manual control
document.addEventListener('DOMContentLoaded', () => {
  OrayanBackend.initAuthUI(() => {
    console.log('[Orayan] Backend authenticated ✓');

    // Example: restore settings on login
    OrayanBackend.loadSettings().then(settings => {
      if (settings && Object.keys(settings).length > 0) {
        console.log('[Orayan] Settings restored:', settings);
        // Apply your settings here, e.g.:
        // applySettings(settings);
      }
    }).catch(() => {});
  });
});

// ── Example: Use backend WS relay instead of direct Binance WS ──
// Replace your existing Binance WebSocket calls with:
//
// OrayanBackend.connectStream(
//   'btcusdt@kline_5m/ethusdt@kline_5m/solusdt@kline_5m',
//   (data) => handleStreamMessage(data),
//   (status) => console.log('[WS]', status)
// );
//
// ── Example: Save an alert ──────────────────────────────────────
// OrayanBackend.saveAlert({ symbol: 'BTCUSDT', grade: 'A+', score: 13, direction: 'LONG', price: 67420 });
//
// ── Example: Use Binance REST proxy ────────────────────────────
// const klines = await OrayanBackend.binance('fapi/v1/klines', { symbol: 'BTCUSDT', interval: '5m', limit: 500 });
