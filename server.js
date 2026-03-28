const express = require('express');
const http = require('http');
const WebSocket = require('ws');
const https = require('https');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const fs = require('fs');
const path = require('path');
const cors = require('cors');

const app = express();
const server = http.createServer(app);

// ─── Config ───────────────────────────────────────────────────────────────────
const PORT = process.env.PORT || 3001;
const JWT_SECRET = process.env.JWT_SECRET || 'orayan-secret-change-in-prod';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

// Ensure data dir exists
if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });

// ─── File DB Helpers ──────────────────────────────────────────────────────────
const readJSON = (file, fallback = {}) => {
  const p = path.join(DATA_DIR, file);
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); }
  catch { return fallback; }
};
const writeJSON = (file, data) => {
  const p = path.join(DATA_DIR, file);
  fs.writeFileSync(p, JSON.stringify(data, null, 2));
};

// ─── Middleware ───────────────────────────────────────────────────────────────
app.use(cors({ origin: '*' }));
app.use(express.json());

const authMiddleware = (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) return res.status(401).json({ error: 'No token' });
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Invalid token' });
  }
};

// ─── Auth Routes ──────────────────────────────────────────────────────────────
app.post('/api/auth/register', (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Missing fields' });

  const users = readJSON('users.json', {});
  if (users[username]) return res.status(409).json({ error: 'User exists' });

  const hash = bcrypt.hashSync(password, 10);
  users[username] = { hash, createdAt: Date.now() };
  writeJSON('users.json', users);

  const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, username });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body;
  const users = readJSON('users.json', {});
  const user = users[username];
  if (!user || !bcrypt.compareSync(password, user.hash)) {
    return res.status(401).json({ error: 'Invalid credentials' });
  }
  const token = jwt.sign({ username }, JWT_SECRET, { expiresIn: '30d' });
  res.json({ token, username });
});

// ─── Settings Routes ──────────────────────────────────────────────────────────
app.get('/api/settings', authMiddleware, (req, res) => {
  const all = readJSON('settings.json', {});
  res.json(all[req.user.username] || {});
});

app.post('/api/settings', authMiddleware, (req, res) => {
  const all = readJSON('settings.json', {});
  all[req.user.username] = { ...req.body, updatedAt: Date.now() };
  writeJSON('settings.json', all);
  res.json({ ok: true });
});

// ─── Alerts History Routes ────────────────────────────────────────────────────
app.get('/api/alerts', authMiddleware, (req, res) => {
  const all = readJSON('alerts.json', {});
  const userAlerts = all[req.user.username] || [];
  const limit = parseInt(req.query.limit) || 200;
  res.json(userAlerts.slice(-limit).reverse());
});

app.post('/api/alerts', authMiddleware, (req, res) => {
  const all = readJSON('alerts.json', {});
  if (!all[req.user.username]) all[req.user.username] = [];
  const alert = { ...req.body, savedAt: Date.now(), id: Date.now().toString() };
  all[req.user.username].push(alert);
  // Keep last 500 alerts per user
  if (all[req.user.username].length > 500) {
    all[req.user.username] = all[req.user.username].slice(-500);
  }
  writeJSON('alerts.json', all);
  res.json({ ok: true, id: alert.id });
});

app.delete('/api/alerts', authMiddleware, (req, res) => {
  const all = readJSON('alerts.json', {});
  all[req.user.username] = [];
  writeJSON('alerts.json', all);
  res.json({ ok: true });
});

// ─── Binance REST Proxy ───────────────────────────────────────────────────────
// Proxies any Binance Futures REST endpoint
// e.g. GET /api/binance/fapi/v1/klines?symbol=BTCUSDT&interval=5m&limit=500
app.get('/api/binance/*', (req, res) => {
  const binancePath = req.params[0];
  const query = new URLSearchParams(req.query).toString();
  const url = `https://fapi.binance.com/${binancePath}${query ? '?' + query : ''}`;

  https.get(url, (bRes) => {
    res.setHeader('Content-Type', 'application/json');
    res.status(bRes.statusCode);
    bRes.pipe(res);
  }).on('error', (e) => {
    res.status(502).json({ error: 'Binance proxy error', detail: e.message });
  });
});

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => res.json({ status: 'ok', ts: Date.now() }));

// ─── WebSocket Relay to Binance ───────────────────────────────────────────────
// Client connects to: ws://your-server/ws/stream?streams=btcusdt@kline_5m/ethusdt@kline_5m
const wss = new WebSocket.Server({ server, path: '/ws/stream' });

wss.on('connection', (clientWs, req) => {
  const urlParams = new URLSearchParams(req.url.split('?')[1] || '');
  const streams = urlParams.get('streams') || '';

  if (!streams) {
    clientWs.close(1008, 'No streams specified');
    return;
  }

  const binanceUrl = `wss://fstream.binance.com/stream?streams=${streams}`;
  console.log(`[WS] Client connected → relaying: ${streams}`);

  let binanceWs;
  let reconnectTimer;
  let alive = true;

  const connect = () => {
    if (!alive) return;
    binanceWs = new WebSocket(binanceUrl);

    binanceWs.on('open', () => {
      console.log(`[WS] Binance connected: ${streams}`);
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'status', status: 'connected' }));
      }
    });

    binanceWs.on('message', (data) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(data);
      }
    });

    binanceWs.on('close', () => {
      if (alive) {
        console.log(`[WS] Binance disconnected, reconnecting in 3s...`);
        reconnectTimer = setTimeout(connect, 3000);
      }
    });

    binanceWs.on('error', (err) => {
      console.error('[WS] Binance error:', err.message);
      binanceWs.terminate();
    });
  };

  connect();

  // Handle subscription updates from client (add/remove streams dynamically)
  clientWs.on('message', (msg) => {
    try {
      const parsed = JSON.parse(msg);
      if (binanceWs && binanceWs.readyState === WebSocket.OPEN) {
        binanceWs.send(JSON.stringify(parsed));
      }
    } catch {}
  });

  clientWs.on('close', () => {
    alive = false;
    clearTimeout(reconnectTimer);
    if (binanceWs) binanceWs.terminate();
    console.log(`[WS] Client disconnected`);
  });

  clientWs.on('error', () => {
    alive = false;
    if (binanceWs) binanceWs.terminate();
  });
});

// ─── Start ────────────────────────────────────────────────────────────────────
server.listen(PORT, () => {
  console.log(`Orayan Backend running on port ${PORT}`);
});
