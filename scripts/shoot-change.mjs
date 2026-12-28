/**
 * Kontaktbogen des Plattenwechsels: hält die Zeitleiste an festen Zeitpunkten an und fotografiert.
 *   node scripts/shoot-change.mjs <Zielordner> [von] [bis] [Anzahl]
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const out = process.argv[2] ?? '.shots';
const [from, to, count] = [Number(process.argv[3] ?? 0.1), Number(process.argv[4] ?? 5.35), Number(process.argv[5] ?? 12)];
mkdirSync(out, { recursive: true });
const t0 = Date.now();
const step = (s) => console.log(`${((Date.now() - t0) / 1000).toFixed(1)} s  ${s}`);
setTimeout(() => (step('Abbruch nach 70 s'), process.exit(1)), 70_000);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.on('pageerror', (e) => console.log('[pageerror]', String(e).slice(0, 500)));
await page.goto(process.env.SV_URL ?? 'http://localhost:1420/');
await page.waitForFunction(() => globalThis.__sakura?.stage, null, { timeout: 60_000 });
await page.evaluate(async () => {
  const { stage, useSettings, player } = globalThis.__sakura;
  useSettings.getState().set({ hintSeen: true, time: 'noon' });
  await stage.settle(1);
  player.toggle();
});
step('Szene bereit');
await page.waitForFunction(() => globalThis.__sakura.usePlayer.getState().playing, null, { timeout: 20_000 });
step('spielt');
await page.waitForTimeout(3200);
await page.evaluate(() => {
  const { player, director } = globalThis.__sakura;
  player.next();
  return new Promise((ok) => {
    const wait = () => (director.timeline ? (director.timeline.pause(), ok()) : setTimeout(wait, 5));
    wait();
  });
});
step('Wechsel läuft');
const shots = [];
for (let i = 0; i < count; i++) {
  const t = from + ((to - from) * i) / Math.max(1, count - 1);
  await page.evaluate((x) => void globalThis.__sakura.director.timeline?.time(x, false), t);
  await page.waitForTimeout(260);
  shots.push({ t, png: (await page.screenshot({ type: 'jpeg', quality: 88, clip: { x: 0, y: 150, width: 1280, height: 570 } })).toString('base64') });
}
step('Aufnahmen fertig');
const sheet = await browser.newPage({ viewport: { width: 1920, height: 100 } });
await sheet.setContent(
  `<body style="margin:0;background:#111;display:grid;grid-template-columns:repeat(3,1fr);gap:4px;font:22px Arial;color:#fff">${shots
    .map((s) => `<div style="position:relative"><img style="width:100%;display:block" src="data:image/jpeg;base64,${s.png}"><span style="position:absolute;left:8px;top:6px">${s.t.toFixed(2)} s</span></div>`)
    .join('')}</body>`,
);
await sheet.waitForTimeout(200);
writeFileSync(join(out, 'wechsel.png'), await sheet.screenshot({ fullPage: true }));
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
