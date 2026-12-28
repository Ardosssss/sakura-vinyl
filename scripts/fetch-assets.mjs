// Lädt die in assets/manifest.json aufgeführten CC0-Quell-Assets von Poly Haven
// nach .assets-src/ und prüft jede Datei gegen die MD5-Summe der offiziellen API.
// Nur nötig, wenn die Szene neu gerendert werden soll – nicht für den App-Build.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '.assets-src');
const headers = { 'User-Agent': 'SakuraVinyl-AssetFetcher/1.0' };
const manifest = JSON.parse(await readFile(join(root, 'assets/manifest.json'), 'utf8'));

const md5 = (buf) => createHash('md5').update(buf).digest('hex');
const exists = (p) => access(p).then(() => true, () => false);

async function files(id) {
  const r = await fetch(`https://api.polyhaven.com/files/${id}`, { headers });
  if (!r.ok) throw new Error(`${id}: HTTP ${r.status}`);
  return r.json();
}

const queue = [];
const add = (path, f) => queue.push({ path: join(out, path), url: f.url, md5: f.md5, size: f.size });

async function collect(kind, id, res) {
  const f = await files(id);
  if (kind === 'models') {
    const g = f.gltf[res].gltf;
    add(`models/${id}/${id}.gltf`, g);
    for (const [name, inc] of Object.entries(g.include)) add(`models/${id}/${name}`, inc);
  } else if (kind === 'hdris') {
    add(`hdris/${id}.hdr`, f.hdri[res].hdr);
  } else {
    for (const [map, short] of [['Diffuse', 'diff'], ['nor_gl', 'nor'], ['Rough', 'rough'], ['AO', 'ao'], ['Displacement', 'disp']]) {
      const e = f[map]?.[res]?.jpg ?? f[map]?.[res]?.png;
      if (e) add(`textures/${id}/${short}.${e.url.split('.').pop()}`, e);
    }
  }
}

await Promise.all(
  Object.entries(manifest)
    .filter(([, v]) => v?.items)
    .flatMap(([kind, v]) => Object.keys(v.items).map((id) => collect(kind, id, v.resolution))),
);

const total = queue.reduce((s, f) => s + f.size, 0);
console.log(`${queue.length} Dateien, ${(total / 1e6).toFixed(0)} MB`);
let failed = 0;
async function worker() {
  for (let f = queue.shift(); f; f = queue.shift()) {
    try {
      if ((await exists(f.path)) && md5(await readFile(f.path)) === f.md5) continue;
      const r = await fetch(f.url, { headers });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const buf = Buffer.from(await r.arrayBuffer());
      if (md5(buf) !== f.md5) throw new Error('MD5 stimmt nicht');
      await mkdir(dirname(f.path), { recursive: true });
      await writeFile(f.path, buf);
    } catch (e) {
      failed++;
      console.error(`FEHLER ${f.url}: ${e.message}`);
    }
  }
}
await Promise.all(Array.from({ length: 10 }, worker));
console.log(failed ? `${failed} Datei(en) fehlgeschlagen` : 'Alle Assets geladen und geprüft.');
process.exit(failed ? 1 : 0);
