// Gateway: auth + catalog + GPU-node scheduler + TURN credentials + signaling relay
import express from 'express';
import http from 'http';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import jwt from 'jsonwebtoken';
import { WebSocketServer, WebSocket } from 'ws';

const SECRET = process.env.JWT_SECRET || 'change-me';
const AGENT_KEY = process.env.AGENT_KEY || 'change-me-too';
const USERS = JSON.parse(process.env.USERS || '{"demo":"demo123"}'); // production: DB + hashed passwords
const NODES = JSON.parse(process.env.NODES || '[{"id":"gpu-1","agentUrl":"http://127.0.0.1:7000","signalUrl":"ws://127.0.0.1:8081"}]');
const MAX_MIN = Number(process.env.MAX_SESSION_MIN || 120);
const GRACE_MS = 60000; // keep session alive this long after browser disconnects (reconnect window)

// Games live in config/games.json (hot-reloaded on change) - no code edits needed to add a game
const GAMES_FILE = process.env.GAMES_FILE || path.resolve('../config/games.json');
let cache = { mtime: 0, data: { profiles: {}, games: [] } };
function loadConfig() {
  try {
    const m = fs.statSync(GAMES_FILE).mtimeMs;
    if (m !== cache.mtime) cache = { mtime: m, data: JSON.parse(fs.readFileSync(GAMES_FILE, 'utf8')) };
  } catch (e) { console.error('games.json error (using last good copy):', e.message); }
  return cache.data;
}
const PUBLIC_FIELDS = ['id', 'title', 'genre', 'tagline', 'emoji', 'accent', 'cover', 'tags', 'featured', 'controls'];

const sessions = new Map(); // id -> { user, game, node, expires, timer }
const busy = new Set();

const app = express();
app.use(express.json());
app.use(express.static('public'));

const auth = (req, res, next) => {
  try { req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET).sub; next(); }
  catch { res.status(401).json({ error: 'unauthorized' }); }
};
const agentCall = (node, path, body) => fetch(`${node.agentUrl}${path}`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-agent-key': AGENT_KEY },
  body: JSON.stringify(body || {}),
  signal: AbortSignal.timeout(10000),
});

app.get('/healthz', (_, res) => res.json({ ok: true, active: sessions.size, nodes: NODES.length }));

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  if (USERS[username] && USERS[username] === password)
    return res.json({ token: jwt.sign({ sub: username }, SECRET, { expiresIn: '12h' }) });
  res.status(401).json({ error: 'invalid credentials' });
});

app.get('/api/games', auth, (_, res) => {
  const c = loadConfig();
  const games = c.games.filter(g => g.enabled !== false)
    .map(g => Object.fromEntries(PUBLIC_FIELDS.filter(k => k in g).map(k => [k, g[k]]))); // never expose launch paths
  res.json({ games, profiles: c.profiles });
});

// STUN + time-limited TURN credentials (coturn --use-auth-secret)
app.get('/api/ice', auth, (_, res) => {
  const servers = [{ urls: 'stun:stun.l.google.com:19302' }];
  if (process.env.TURN_URL && process.env.TURN_SECRET) {
    const username = String(Math.floor(Date.now() / 1000) + 3600);
    const credential = crypto.createHmac('sha1', process.env.TURN_SECRET).update(username).digest('base64');
    servers.push({ urls: process.env.TURN_URL, username, credential });
  }
  res.json(servers);
});

app.post('/api/sessions', auth, async (req, res) => {
  const game = loadConfig().games.find(g => g.enabled !== false && g.id === req.body?.gameId);
  if (!game) return res.status(400).json({ error: 'অজানা গেম' });
  if ([...sessions.values()].some(s => s.user === req.user))
    return res.status(409).json({ error: 'আপনার একটি সেশন আগে থেকেই চালু আছে' });
  const node = NODES.find(n => !busy.has(n.id));
  if (!node) return res.status(503).json({ error: 'সব GPU সার্ভার ব্যস্ত, পরে চেষ্টা করুন' });
  busy.add(node.id);
  try {
    const r = await agentCall(node, '/launch', { game: game.id });
    if (!r.ok) throw new Error(`agent ${r.status}`);
    const id = crypto.randomUUID();
    sessions.set(id, { user: req.user, game: game.id, node, expires: Date.now() + MAX_MIN * 60000 });
    res.json({ sessionId: id });
  } catch (e) {
    busy.delete(node.id);
    console.error('launch failed:', e.message);
    res.status(502).json({ error: 'গেম চালু করা যায়নি, একটু পরে চেষ্টা করুন' });
  }
});

async function stopSession(id) {
  const s = sessions.get(id); if (!s) return;
  sessions.delete(id);
  clearTimeout(s.timer);
  try { await agentCall(s.node, '/stop'); } catch (e) { console.error('stop failed:', e.message); }
  busy.delete(s.node.id);
}

app.delete('/api/sessions/:id', auth, async (req, res) => {
  if (sessions.get(req.params.id)?.user === req.user) await stopSession(req.params.id);
  res.json({ ok: true });
});

setInterval(() => { for (const [id, s] of sessions) if (s.expires < Date.now()) stopSession(id); }, 30000);

// ---- Signaling relay: browser <-> GPU node streamer ----
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/signal' });
wss.on('connection', (client, req) => {
  const q = new URL(req.url, 'http://x').searchParams;
  const id = q.get('session');
  let s;
  try { const user = jwt.verify(q.get('token'), SECRET).sub; s = sessions.get(id); if (s && s.user !== user) s = null; } catch {}
  if (!s) return client.close(4401);
  clearTimeout(s.timer);

  const upstream = new WebSocket(s.node.signalUrl);
  const queue = [];
  upstream.on('open', () => queue.splice(0).forEach(m => upstream.send(m)));
  client.on('message', m => {
    const t = m.toString();
    upstream.readyState === WebSocket.OPEN ? upstream.send(t) : queue.push(t);
  });
  upstream.on('message', m => { if (client.readyState === WebSocket.OPEN) client.send(m.toString()); });
  upstream.on('error', e => { console.error('upstream error:', e.message); client.close(4502); });
  client.on('error', () => upstream.close());
  upstream.on('close', () => client.close());
  client.on('close', () => {
    upstream.close();
    s.timer = setTimeout(() => stopSession(id), GRACE_MS); // free the GPU if user doesn't come back
  });
});

process.on('unhandledRejection', e => console.error('unhandledRejection:', e));
server.listen(process.env.PORT || 8080, () => console.log('gateway on :' + (process.env.PORT || 8080)));
