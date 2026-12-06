// node config/validate.mjs  -> run after editing games.json
import fs from 'fs';
const cfg = JSON.parse(fs.readFileSync(new URL('./games.json', import.meta.url), 'utf8'));
const errs = [], ids = new Set();
const hex = /^#[0-9a-fA-F]{6}$/;
for (const g of cfg.games) {
  const at = `game "${g.id}"`;
  if (!/^[a-z0-9_-]+$/.test(g.id || '')) errs.push(`${at}: id must be lowercase letters/digits/_-`);
  if (ids.has(g.id)) errs.push(`${at}: duplicate id`); ids.add(g.id);
  if (!g.title) errs.push(`${at}: title missing`);
  if (!cfg.profiles[g.controls]) errs.push(`${at}: unknown controls profile "${g.controls}"`);
  if (g.accent && !(g.accent.length === 2 && g.accent.every(c => hex.test(c)))) errs.push(`${at}: accent must be two #rrggbb colors`);
  const l = g.launch || {};
  if (!/^[\w.\- ]+\.exe$/i.test(l.process || '')) errs.push(`${at}: launch.process must be an .exe name`);
  if (l.type === 'steam' && !Number.isInteger(l.appid)) errs.push(`${at}: steam launch needs integer appid`);
  else if (l.type === 'exe' && !l.path) errs.push(`${at}: exe launch needs path`);
  else if (!['steam', 'exe'].includes(l.type)) errs.push(`${at}: launch.type must be steam or exe`);
}
for (const [n, p] of Object.entries(cfg.profiles))
  if (!p.stick || !(p.buttons || []).every(b => b.label && (b.key || b.mouse != null))) errs.push(`profile "${n}": invalid stick/buttons`);
console.log(errs.length ? errs.map(e => '✗ ' + e).join('\n') : `✓ config OK (${cfg.games.length} games, ${Object.keys(cfg.profiles).length} profiles)`);
process.exit(errs.length ? 1 : 0);
