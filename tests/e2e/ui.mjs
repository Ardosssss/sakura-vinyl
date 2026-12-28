/**
 * Bedienungstest im echten Browser: Gegenstände anklicken, Leiste, Bereiche, Tastatur, schnelles Überspringen.
 *   npm run dev      (in einem zweiten Terminal)
 *   npm run test:ui
 */
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';

const url = process.env.SV_URL ?? 'http://localhost:1420/';
setTimeout(() => (console.error('Abbruch: Zeitlimit'), process.exit(1)), 100_000);

const browser = await chromium.launch({
  channel: 'chrome',
  headless: true,
  args: ['--enable-gpu', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--autoplay-policy=no-user-gesture-required'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(8000);
const problems = [];
page.on('pageerror', (e) => problems.push(String(e)));
page.on('console', (m) => m.type() === 'error' && problems.push(m.text()));

const at = (x, y) => [x * 1280, y * 720];
const SPOT = { lamp: at(0.845, 0.65), cover: at(0.29, 0.66), deck: at(0.5, 0.83), stack: at(0.74, 0.81), window: at(0.5, 0.25) };
const ui = () => page.evaluate(() => { const { useUi, useSettings, usePlayer, director } = globalThis.__sakura; const p = usePlayer.getState(); return { panel: useUi.getState().panel, awake: useUi.getState().awake, lamp: useSettings.getState().lamp, playing: p.playing, track: p.track?.id, changing: director.changing, disc: director.oldDisc?.key }; });
const until = (fn, arg, timeout = 15_000) => page.waitForFunction(fn, arg, { timeout });
/** Wählt ein Optionsfeld mit einem echten Mausklick. */
const pick = (name) => page.getByRole('radio', { name, exact: true }).click();
let failed = 0;
async function check(name, fn) {
  const t = Date.now();
  try {
    await fn();
    console.log(`ok      ${name}  (${Date.now() - t} ms)`);
  } catch (e) {
    failed++;
    console.log(`FEHLER  ${name}: ${String(e.message ?? e).split('\n').slice(0, 9).join(' | ')}`);
  }
}

await page.goto(url);
await until(() => globalThis.__sakura?.stage, null, 60_000);
await page.evaluate(() => globalThis.__sakura.useSettings.getState().set({ language: 'de', season: 'spring', time: 'noon', weather: 'sunny', lamp: 'auto' }));

await check('Hinweis beim ersten Start lässt sich bestätigen', async () => {
  await page.getByRole('button', { name: 'Verstanden' }).click();
  await page.locator('.hint').waitFor({ state: 'detached' });
});
await check('Lampe schaltet um und zeigt ihre Beschriftung', async () => {
  await page.mouse.move(...SPOT.lamp, { steps: 4 });
  await page.getByText('Lampe einschalten').waitFor({ timeout: 4000 });
  await page.mouse.click(...SPOT.lamp);
  assert.equal((await ui()).lamp, 'on');
  await page.mouse.click(...SPOT.lamp);
  assert.equal((await ui()).lamp, 'off');
});
await check('Plattenspieler startet und pausiert', async () => {
  await page.mouse.click(...SPOT.deck);
  await until(() => globalThis.__sakura.usePlayer.getState().playing);
  await page.mouse.click(...SPOT.deck);
  await until(() => !globalThis.__sakura.usePlayer.getState().playing);
});
await check('Fenster öffnet die Umgebung', async () => {
  await page.mouse.click(...SPOT.window);
  await page.getByRole('dialog', { name: 'Umgebung' }).waitFor();
  await pick('Schnee');
  assert.equal(await page.evaluate(() => globalThis.__sakura.useSettings.getState().weather), 'snow');
  await pick('Sonnig');
  await page.keyboard.press('Escape');
  assert.equal((await ui()).panel, null);
});
await check('Cover öffnet das Album', async () => {
  await page.mouse.click(...SPOT.cover);
  await page.getByRole('dialog', { name: 'Album' }).getByRole('heading', { level: 3 }).waitFor();
  await page.getByRole('button', { name: 'Schliessen' }).click();
});
await check('Stapel öffnet die Musikauswahl, Titel lässt sich wählen', async () => {
  await page.mouse.click(...SPOT.stack);
  const dialog = page.getByRole('dialog', { name: 'Musik' });
  await dialog.getByText('Mondlicht').click();
  await until(() => globalThis.__sakura.usePlayer.getState().track.id === 'demo:tsukiakari:0');
  await until(() => globalThis.__sakura.director.changing, null, 4000);
  await page.keyboard.press('Escape');
});
await check('Schnelles Überspringen endet beim zuletzt gewählten Titel', async () => {
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(120);
  }
  const want = (await ui()).track;
  await until(() => { const { director } = globalThis.__sakura; return !director.changing; }, null, 25_000);
  const s = await ui();
  assert.equal(s.disc, want);
  assert.equal(s.track, want);
});
await check('Leertaste schaltet die Wiedergabe', async () => {
  const before = (await ui()).playing;
  await page.keyboard.press(' ');
  await until((b) => globalThis.__sakura.usePlayer.getState().playing !== b, before);
});
await check('Einstellungen: Sprache wechseln und dauerhaft speichern', async () => {
  await page.mouse.move(400, 300);
  await page.getByRole('button', { name: 'Einstellungen' }).click();
  await pick('English');
  await page.getByRole('dialog', { name: 'Settings' }).waitFor();
  await page.waitForTimeout(600);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('sakura-vinyl.settings')).language), 'en');
  await pick('Deutsch');
  await page.keyboard.press('Escape');
});
await check('Leiste erscheint bei Mausbewegung und verschwindet nach drei Sekunden', async () => {
  await page.mouse.move(500, 200);
  await page.mouse.move(520, 210);
  await page.locator('.bar[data-visible=true]').waitFor({ timeout: 1000 });
  const t = Date.now();
  await page.locator('.bar[data-visible=false]').waitFor({ state: 'attached', timeout: 6000 });
  const s = (Date.now() - t) / 1000;
  assert.ok(s > 2.4 && s < 4.4, `verschwand nach ${s.toFixed(1)} s`);
});
await check('Spotify-Modus: Titel lassen die Szene in Ruhe, der Knopf wechselt die Platte', async () => {
  const song = (n) => page.evaluate((id) => globalThis.__sakura.usePlayer.setState({ track: { id, title: id, artist: 'Test', album: id, albumId: id, cover: null, duration: 200, links: { track: 'https://open.spotify.com/' } }, playing: true }), `titel-${n}`);
  await page.evaluate(() => globalThis.__sakura.useSettings.getState().set({ source: 'spotify' }));
  await song(1);
  await song(2);
  await page.waitForTimeout(400);
  const s = await ui();
  assert.deepEqual([s.track, s.changing, s.disc], ['titel-2', false, 'spotify']);
  await page.mouse.move(420, 260);
  await page.mouse.move(440, 270);
  await page.getByRole('button', { name: 'Platte jetzt wechseln' }).click();
  await until(() => globalThis.__sakura.director.changing, null, 2000);
  await until(() => !globalThis.__sakura.director.changing, null, 12_000);
  assert.match((await ui()).disc, /^spotify:/);
  await page.evaluate(() => globalThis.__sakura.useSettings.getState().set({ source: 'demo' }));
  await until(() => globalThis.__sakura.usePlayer.getState().track?.id.startsWith('demo:'));
});
await check('Szene baut sich nach verlorenem Grafikkontext neu auf, die Musik läuft weiter', async () => {
  await page.evaluate(() => {
    const { stage, usePlayer, player } = globalThis.__sakura;
    if (!usePlayer.getState().playing) player.toggle();
    globalThis.__old = stage;
    stage.gl.getContext().getExtension('WEBGL_lose_context').loseContext();
  });
  await page.locator('.curtain[data-open=false]').waitFor({ timeout: 3000 });
  await until(() => globalThis.__sakura.stage !== globalThis.__old && globalThis.__sakura.stage.stats.fps > 5, null, 40_000);
  await page.locator('.curtain[data-open=true]').waitFor({ state: 'attached', timeout: 3000 });
  assert.equal((await ui()).playing, true);
});
await check('Keine Fehler in der Konsole', async () => assert.deepEqual(problems, []));

console.log(failed ? `${failed} fehlgeschlagen` : 'alles bestanden');
await Promise.race([browser.close(), new Promise((r) => setTimeout(r, 3000))]);
process.exit(failed ? 1 : 0);
