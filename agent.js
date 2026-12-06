// Runs on each GPU machine (Windows, interactive desktop). Launches games defined in config/games.json.
import express from 'express';
import net from 'net';
import fs from 'fs';
import path from 'path';
import { spawn, execFileSync } from 'child_process';

const AGENT_KEY = process.env.AGENT_KEY || 'change-me-too';
const STREAMER_PORT = Number(process.env.STREAMER_PORT || 8081);
const GAMES_FILE = process.env.GAMES_FILE || path.resolve('../config/games.json');

const loadGames = () => JSON.parse(fs.readFileSync(GAMES_FILE, 'utf8')).games.filter(g => g.enabled !== false);

// launch.type: "steam" {appid} | "exe" {path,args}.  Add new types here if ever needed (epic, battle.net...).
const LAUNCHERS = {
  steam: l => ({ cmd: 'cmd', args: ['/c', 'start', '', `steam://rungameid/${Number(l.appid)}`] }),
  exe:   l => ({ cmd: l.path, args: l.args || [] }),
};

const probe = port => new Promise(resolve => {
  const s = net.connect(port, '127.0.0.1');
  s.setTimeout(1500);
  s.on('connect', () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
  s.on('timeout', () => { s.destroy(); resolve(false); });
});

try {
  for (const g of loadGames())
    if (g.launch?.type === 'exe' && !fs.existsSync(g.launch.path)) console.warn(`WARNING: "${g.id}" launcher not found: ${g.launch.path}`);
} catch (e) { console.error('Cannot read games config:', e.message); }

const app = express();
app.use(express.json());
app.use((req, res, next) => req.headers['x-agent-key'] === AGENT_KEY ? next() : res.sendStatus(403));

let current = null; // process image name of running game
function killCurrent() {
  if (!current) return;
  try { execFileSync('taskkill', ['/F', '/IM', current], { stdio: 'ignore' }); } catch {}
  current = null;
}

app.get('/health', async (_, res) => res.json({ ok: true, streamer: await probe(STREAMER_PORT), running: current }));

app.post('/launch', async (req, res) => {
  let g;
  try { g = loadGames().find(x => x.id === req.body?.game); } catch (e) { return res.status(500).json({ error: 'config unreadable' }); }
  const build = g && LAUNCHERS[g.launch?.type];
  if (!build) return res.status(400).json({ error: 'unknown game' });
  if (!(await probe(STREAMER_PORT))) return res.status(503).json({ error: 'streamer not running' });
  killCurrent();
  try {
    const { cmd, args } = build(g.launch);
    const child = spawn(cmd, args, { detached: true, stdio: 'ignore' });
    child.on('error', e => console.error('spawn error:', e.message));
    child.unref();
    current = g.launch.process;
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post('/stop', (_, res) => { killCurrent(); res.json({ ok: true }); });

process.on('uncaughtException', e => console.error('uncaught:', e));
app.listen(7000, '0.0.0.0', () => console.log('agent on :7000 (firewall: allow gateway IP only)'));
