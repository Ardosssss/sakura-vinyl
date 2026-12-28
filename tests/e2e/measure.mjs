/**
 * Misst Prozessor, Grafik und Speicher der gebauten App im Vollbild je Qualitätsstufe und minimiert.
 *   npm run app:build
 *   npm run measure             (oder mit Pfad zu einer anderen .exe)
 *
 * Vorher andere grafiklastige Programme schliessen. Bricht ab, wenn bereits Daten der App vorhanden sind.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const here = dirname(fileURLToPath(import.meta.url));
const exe = resolve(process.argv[2] ?? join(here, '../../src-tauri/target/release/sakura-vinyl.exe'));
const config = join(process.env.APPDATA, 'app.sakuravinyl.desktop');
const local = join(process.env.LOCALAPPDATA, 'app.sakuravinyl.desktop');
const settings = join(config, 'settings.json');
if (existsSync(settings)) {
  console.error(`Abbruch: ${settings} existiert bereits.`);
  process.exit(2);
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const helper = spawn('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(here, 'window.ps1')], { stdio: ['pipe', 'pipe', 'inherit'] });
const answers = [];
createInterface({ input: helper.stdout }).on('line', (l) => answers.shift()?.(JSON.parse(l)));
const ask = (...cmd) => new Promise((r) => (answers.push(r), helper.stdin.write(`${cmd.join(' ')}\n`)));

mkdirSync(config, { recursive: true });
writeFileSync(settings, JSON.stringify({ version: 1, language: 'de', volume: 0, hintSeen: true, time: 'noon', quality: 'balanced', windowMode: 'fullscreen', batterySaver: false }));
const PORT = 9338;
const app = spawn(exe, [], { env: { ...process.env, WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${PORT}` }, stdio: 'ignore' });
function cleanup() {
  app.kill();
  helper.kill();
  for (const d of [config, local]) {
    try {
      rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
    } catch (e) {
      console.log(`Nicht aufgeräumt: ${d} (${e.code})`);
    }
  }
}
process.on('uncaughtException', (e) => (console.error(e), cleanup(), process.exit(1)));
setTimeout(() => (console.error('Abbruch: Zeitlimit'), cleanup(), process.exit(1)), 160_000);

let browser;
for (let i = 0; !browser && i < 50; i++) {
  await wait(400);
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${PORT}`).catch(() => null);
}
const page = browser.contexts()[0].pages()[0];
await page.locator('.curtain[data-open=true]').waitFor({ state: 'attached', timeout: 45_000 });
await page.keyboard.press(' ');

async function measure(name, seconds = 8) {
  await wait(8000); // Auflösung einpendeln lassen, Leiste verschwindet
  const a = await ask('usage', app.pid);
  const t = Date.now();
  const gpu = [];
  while (Date.now() - t < seconds * 1000) {
    gpu.push((await ask('usage', app.pid)).gpu);
    await wait(700);
  }
  const b = await ask('usage', app.pid);
  const cpu = ((b.cpuMs - a.cpuMs) / (Date.now() - t) / cpus().length) * 100;
  const mean = gpu.reduce((x, y) => x + y, 0) / gpu.length;
  console.log(`${new Date().toLocaleTimeString('de-CH')} ${name.padEnd(12)} Prozessor ${cpu.toFixed(1)} %  Grafik ${mean.toFixed(0)} %  Speicher ${b.privateMb} MB  Grafikspeicher ${b.gpuMb} MB`);
}
/** Stufe über die Oberfläche wählen und die tatsächliche Auflösung ablesen. */
async function quality(label) {
  await page.mouse.move(400 + Math.random() * 50, 300);
  await page.getByRole('button', { name: 'Einstellungen', exact: true }).click();
  await page.getByRole('radio', { name: label, exact: true }).click();
  await wait(3500);
  const line = await page.getByText(/^Aktuell/).textContent();
  await page.keyboard.press('Escape');
  console.log(line);
}
await wait(25_000); // Start, Übersetzen der Shader und erste Auflösungsmessungen abwarten
for (const q of process.argv[3]?.split(',') ?? ['Eco', 'Ausgewogen', 'Hoch']) {
  await quality(q);
  await measure(q);
}
await ask('minimize', app.pid);
await measure('Minimiert', 5);
cleanup();
process.exit(0);
