/**
 * Prüfaufnahmen der laufenden Szene mit dem installierten Chrome (eigenes, leeres Profil).
 *   node scripts/shoot.mjs <Zielordner> '<JSON-Liste von Aufnahmen>'
 * Aufnahme: { name, w, h, dpr, set: {Einstellungen}, clock: "ISO", wait: ms, eval: "Ausdruck", scale }
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const out = process.argv[2] ?? '.shots';
const shots = JSON.parse(process.argv[3] ?? '[{"name":"default"}]');
const url = process.env.SV_URL ?? 'http://localhost:1420/?debug';
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', '--mute-audio'],
});
const page = await browser.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: Number(process.env.SV_DPR ?? 1) });
const seen = new Set();
const log = (t) => !seen.has(t) && seen.add(t) && console.log(t.slice(0, 1500));
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && log(`[${m.type()}] ${m.text()}`));
page.on('pageerror', (e) => log(`[pageerror] ${e.stack ?? e}`));
await page.goto(url);
try {
  await page.waitForFunction(() => globalThis.__sakura?.stage, null, { timeout: 60_000 });
  for (const s of shots) {
    await page.setViewportSize({ width: s.w ?? 1600, height: s.h ?? 900 });
    await page.evaluate(async ({ set, clock, scale, ui }) => {
      const { stage, useSettings, useUi } = globalThis.__sakura;
      useSettings.getState().set({ hintSeen: true });
      if (ui) useUi.setState(ui);
      if (clock) stage.clock = () => new Date(clock);
      if (set) useSettings.getState().set({ ...set, effects: { ...useSettings.getState().effects, ...set.effects } });
      await stage.settle(scale === undefined ? 1 : scale);
    }, s);
    if (s.eval) log(`${s.name}: ${JSON.stringify(await page.evaluate(s.eval))}`);
    await page.waitForTimeout(s.wait ?? 700);
    await page.screenshot({ path: join(out, `${s.name}.png`), ...(s.clip ? { clip: { x: s.clip[0], y: s.clip[1], width: s.clip[2], height: s.clip[3] } } : {}) });
    const st = await page.evaluate(() => ({ ...globalThis.__sakura.stage.stats }));
    console.log(s.name, JSON.stringify(st, (_, v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)));
  }
} catch (e) {
  console.log('FEHLER', String(e).slice(0, 800));
  await page.screenshot({ path: join(out, 'fehler.png') }).catch(() => {});
}
// Unter Speicherdruck kann das Schliessen hängen; beim Beenden räumt Playwright den Prozess selbst ab
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 4000))]);
process.exit(0);
