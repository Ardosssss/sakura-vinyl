/**
 * Prüft die gebaute Windows-App von aussen: Start, Einstellungsdatei, eigene Musik, Vollbild,
 * Desktop-Hintergrund, Infobereich, Autostart, Beenden, Fensterlage nach einem Neustart.
 *   npx tauri build --debug --no-bundle
 *   npm run test:app            (oder mit Pfad zu einer anderen .exe)
 *
 * Bricht ab, wenn bereits Daten der App vorhanden sind, damit keine echten Einstellungen verloren gehen.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const exe = resolve(process.argv[2] ?? join(here, '../../src-tauri/target/debug/sakura-vinyl.exe'));
// Mit SV_APP_ID lässt sich ein eigens gebautes Prüfprogramm testen, ohne die Daten einer echten Installation zu berühren
const ID = process.env.SV_APP_ID ?? 'app.sakuravinyl.desktop';
const config = join(process.env.APPDATA, ID);
const local = join(process.env.LOCALAPPDATA, ID);
const settingsFile = join(config, 'settings.json');
if (existsSync(settingsFile)) {
  console.error(`Abbruch: ${settingsFile} existiert bereits.`);
  process.exit(2);
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, timeout = 8000, step = 150) {
  const t = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t > timeout) throw new Error(`Zeitlimit: ${fn}`);
    await wait(step);
  }
}
// Ein dauerhaft laufender Hilfsprozess ist viel schneller als ein PowerShell-Start je Abfrage
const helper = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'window.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = [];
createInterface({ input: helper.stdout }).on('line', (l) => answers.shift()?.(JSON.parse(l)));
const ask = (...cmd) => new Promise((r) => (answers.push(r), helper.stdin.write(`${cmd.join(' ')}\n`)));
const info = () => ask('info', app.pid);
const rect = ({ x, y, width, height }) => [x, y, width, height];
const saved = () => JSON.parse(readFileSync(settingsFile, 'utf8'));

/** Kurzer Ton als WAV-Datei. */
function wav(file, seconds, hz) {
  const rate = 8000;
  const n = rate * seconds;
  const b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n * 2, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate * 2, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write('data', 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin((i / rate) * hz * Math.PI * 2) * 300), 44 + i * 2);
  writeFileSync(file, b);
}
const music = mkdtempSync(join(tmpdir(), 'sakura-vinyl-musik-'));
mkdirSync(join(music, 'Ä Ordner # 1'));
wav(join(music, 'Ä Ordner # 1', '01 Erster Titel.wav'), 20, 330);
wav(join(music, 'Ä Ordner # 1', '02 Zweiter Titel.wav'), 20, 440);
writeFileSync(join(music, 'Ä Ordner # 1', 'cover.png'), readFileSync(join(here, '../../public/icon.png')));

mkdirSync(config, { recursive: true });
writeFileSync(settingsFile, JSON.stringify({ version: 1, language: 'de', volume: 0.05, hintSeen: true, time: 'noon', quality: 'balanced', folders: [music] }));

const PORT = 9337;
const env = { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` };
let app = spawn(exe, [], { env, stdio: 'ignore' });
let ended = false;
app.on('exit', () => (ended = true));
const paper = await ask('wallpaper');
let browser;
let failed = 0;

function cleanup() {
  if (!ended) app.kill();
  helper.kill();
  for (const d of [config, local, music]) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
    } catch (e) {
      console.log(`Nicht aufgeräumt: ${d} (${e.code})`);
    }
  }
}
process.on('uncaughtException', (e) => (console.error(e), cleanup(), process.exit(1)));
setTimeout(() => (console.error('Abbruch: Zeitlimit'), cleanup(), process.exit(1)), 110_000);

async function check(name, fn) {
  const t = Date.now();
  try {
    const note = await fn();
    console.log(`ok      ${name}  (${Date.now() - t} ms)${note ? `  ${note}` : ''}`);
  } catch (e) {
    failed++;
    console.log(`FEHLER  ${name}: ${String(e.message ?? e).split('\n').filter((l) => l.trim()).slice(0, 14).join(' | ')}`);
  }
}

const problems = [];
let page;
await check('Startet und zeigt das Fenster', async () => {
  browser = await until(() => chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null), 20_000, 400);
  page = await until(() => browser.contexts()[0]?.pages().find((p) => /tauri\.localhost/.test(p.url())), 10_000);
  page.setDefaultTimeout(8000);
  page.on('pageerror', (e) => problems.push(String(e)));
  page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));
  await page.locator('.curtain[data-open=true]').waitFor({ state: 'attached', timeout: 45_000 });
  assert.equal(await page.locator('.failure').count(), 0, 'Szene konnte nicht gestartet werden');
  const w = await until(async () => { const i = await info(); return i?.visible && i; });
  return `${w.width} × ${w.height}`;
});
if (!page) {
  cleanup();
  process.exit(1);
}
const invoke = (cmd, args) => page.evaluate(([c, a]) => window.__TAURI_INTERNALS__.invoke(c, a), [cmd, args ?? {}]);
const awake = async () => {
  const s = page.viewportSize() ?? { width: 800, height: 500 };
  await page.mouse.move(s.width / 3 + Math.random() * 60, 200);
};
const open = async (name) => {
  await awake();
  await page.getByRole('button', { name, exact: true }).click();
};

await check('Hardware, Energie und Monitore werden erkannt', async () => {
  const [hw, power, monitors] = await Promise.all([invoke('system_hardware'), invoke('system_power'), invoke('window_monitors')]);
  assert.ok(hw.gpus.length && hw.cpuThreads > 0 && hw.memoryMb > 1000);
  assert.equal(typeof power.onBattery, 'boolean');
  assert.equal(monitors.filter((m) => m.primary).length, 1);
  return `${hw.gpus.map((g) => g.name).join(', ')}; ${monitors.map((m) => `${m.width}×${m.height}`).join(', ')}`;
});

await check('Eigene Musik: Ordner mit Sonderzeichen einlesen, Cover laden, abspielen', async () => {
  await open('Musik');
  await page.getByRole('tab', { name: 'Eigene Musik' }).click();
  await page.getByText('Zweiter Titel').first().click();
  await until(() => page.evaluate(() => /Zweiter Titel/.test(document.querySelector('.bar')?.textContent ?? '')));
  const pos = () => page.getByRole('slider', { name: 'Position im Titel' }).evaluate((e) => Number(e.value));
  await until(async () => (await pos()) > 1.5, 12_000, 300);
  assert.equal(saved().source, 'local');
  await page.keyboard.press('Escape');
});

const monitor = async () => (await invoke('window_monitors')).find((x) => x.primary);
let place;
await check('Vollbild füllt den Monitor, danach steht das Fenster wieder am alten Ort', async () => {
  const m = await monitor();
  place = rect(await ask('move', app.pid, m.x + 140, m.y + 90, 1500, 960));
  await page.keyboard.press('f');
  const f = await until(async () => { const i = await info(); return i.width === m.width && i.height === m.height && i; });
  assert.deepEqual([f.x, f.y], [m.x, m.y]);
  await until(() => saved().windowMode === 'fullscreen');
  await wait(800);
  await page.keyboard.press('Escape');
  await until(async () => (await info()).width < m.width);
  await until(() => saved().windowMode === 'window');
  await wait(300);
  assert.deepEqual(rect(await info()), place);
});

await check('Desktop-Hintergrund: liegt in der Desktop-Ebene und löst sich sauber', async () => {
  const m = await monitor();
  await open('Einstellungen');
  await page.getByRole('tab', { name: 'Fenster' }).click();
  await page.getByRole('radio', { name: 'Desktop-Hintergrund' }).click();
  // Einhängen und Vergrössern sind zwei Schritte; mit mehreren Monitoren liegt dazwischen ein Moment
  const i = await until(async () => { const w = await info(); return w?.parent && w.width === m.width && w; });
  assert.match(i.parent, /^(Progman|WorkerW)$/);
  assert.deepEqual([i.width, i.height], [m.width, m.height]);
  assert.ok(i.visible);
  await wait(1500);
  // Die Szene füllt den Monitor bis an den Rand
  assert.deepEqual(await page.evaluate(() => [Math.round(innerWidth * devicePixelRatio), Math.round(innerHeight * devicePixelRatio)]), [m.width, m.height]);
  assert.equal(await page.locator('.bar[data-visible=true]').count(), 0);
  await until(() => saved().windowMode === 'wallpaper');
  // Rückweg 1: App erneut starten (gleicher Weg wie ein Klick auf das Symbol im Infobereich)
  const second = spawn(exe, [], { env, stdio: 'ignore' });
  await new Promise((r) => second.on('exit', r));
  await until(async () => { const x = await info(); return x && !x.parent && x.visible; });
  await until(() => saved().windowMode === 'window');
  // Rückweg 2: Menü im Infobereich
  await invoke('plugin:event|emit', { event: 'tray', payload: 'wallpaper' });
  await until(async () => (await info())?.parent);
  await invoke('plugin:event|emit', { event: 'tray', payload: 'wallpaper' });
  await until(async () => { const x = await info(); return x && !x.parent && x.visible; });
  await wait(300);
  assert.deepEqual(rect(await info()), place);
  assert.equal(await ask('wallpaper'), paper, 'Hintergrundbild verändert');
  await until(() => saved().windowMode === 'window');
  return `Ebene ${i.parent}`;
});

await check('Autostart lässt sich ein- und ausschalten', async () => {
  const before = await ask('autostart');
  assert.doesNotMatch(before, /sakura/i);
  await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:autostart|enable'));
  assert.match(await ask('autostart'), /sakura/i);
  await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:autostart|disable'));
  assert.equal(await ask('autostart'), before);
});

await check('Schliessen legt die App in den Infobereich, ein zweiter Start holt sie zurück', async () => {
  await ask('close', app.pid);
  await until(async () => (await info())?.visible === false);
  assert.equal(ended, false);
  const second = spawn(exe, [], { env, stdio: 'ignore' });
  await new Promise((r) => second.on('exit', r));
  await until(async () => (await info())?.visible === true);
});

await check('Spotify: getrennter Zustand, ungültige Client-ID wird abgelehnt', async () => {
  const s = await invoke('spotify_status');
  assert.equal(s.connected, false);
  assert.equal(s.redirectUri, 'http://127.0.0.1:43897/callback');
  const code = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('spotify_connect', { clientId: 'falsch' }).then(() => 'ok', (e) => e.code));
  assert.equal(code, 'client_id');
});

await check('Fremde Adressen lassen sich nicht öffnen', async () => {
  const r = await page.evaluate(() => window.__TAURI_INTERNALS__.invoke('plugin:opener|open_url', { url: 'https://example.com/' }).then(() => 'geöffnet', () => 'verweigert'));
  assert.equal(r, 'verweigert');
});

await check('Keine Fehler in der Konsole', async () => assert.deepEqual(problems, []));

await check('Beenden schliesst den Prozess', async () => {
  void invoke('app_quit').catch(() => {});
  await until(() => ended);
});

await check('Nach einem Neustart steht das Fenster am letzten Ort', async () => {
  app = spawn(exe, [], { stdio: 'ignore' });
  ended = false;
  app.on('exit', () => (ended = true));
  const i = await until(async () => { const w = await info(); return w?.visible && w; }, 30_000, 300);
  assert.deepEqual(rect(i), place);
});

cleanup();
console.log(failed ? `${failed} fehlgeschlagen` : 'alles bestanden');
process.exit(failed ? 1 : 0);
