/**
 * Erzeugt THIRD_PARTY_LICENSES.md aus dem, was tatsächlich im Programm steckt:
 *   npm-Pakete   laut Vite-Build (dist/licenses.json)
 *   Rust-Pakete  laut Abhängigkeitsbaum für Windows, ohne reine Build- und Testhilfen
 *
 *   npm run build
 *   npm run licenses
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (...p) => readFileSync(join(root, ...p), 'utf8');

const LICENSE_FILE = /^(licen[sc]e|copying|copyright|notice|unlicense)/i;
function textsIn(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((f) => f.isFile() && LICENSE_FILE.test(f.name) && !/\.(rs|js|ts|json|toml)$/i.test(f.name))
    .map((f) => readFileSync(join(dir, f.name), 'utf8'));
}

// --- npm -----------------------------------------------------------------------------
if (!existsSync(join(root, 'dist', 'licenses.json'))) {
  console.error('dist/licenses.json fehlt – zuerst „npm run build“ ausführen.');
  process.exit(1);
}
const npm = JSON.parse(read('dist', 'licenses.json')).map((p) => {
  const pkg = JSON.parse(read('node_modules', p.name, 'package.json'));
  const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  return {
    name: p.name,
    version: p.version,
    license: p.identifier ?? pkg.license ?? 'siehe Projektseite',
    url: (pkg.homepage ?? repo ?? '').replace(/^git\+/, '').replace(/\.git$/, ''),
    texts: p.text ? [p.text] : textsIn(join(root, 'node_modules', p.name)),
  };
});

// --- Rust ----------------------------------------------------------------------------
const target = 'x86_64-pc-windows-gnu';
const r = spawnSync('cargo', ['metadata', '--format-version', '1', '--locked', '--filter-platform', target, '--manifest-path', join(root, 'src-tauri', 'Cargo.toml')], { encoding: 'utf8', maxBuffer: 1 << 28 });
if (r.status !== 0) {
  console.error(r.error?.message ?? r.stderr);
  process.exit(1);
}
const meta = JSON.parse(r.stdout);
const packages = new Map(meta.packages.map((p) => [p.id, p]));
const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
const used = new Set();
const visit = (id) => {
  if (used.has(id)) return;
  used.add(id);
  for (const d of nodes.get(id).deps) if (d.dep_kinds.some((k) => k.kind === null)) visit(d.pkg);
};
visit(meta.resolve.root);
used.delete(meta.resolve.root);
const rust = [...used].map((id) => {
  const p = packages.get(id);
  const dir = dirname(p.manifest_path);
  return { name: p.name, version: p.version, license: p.license ?? 'siehe Projektseite', url: p.repository ?? `https://crates.io/crates/${p.name}`, texts: textsIn(dir) };
});

// --- Ausgabe -------------------------------------------------------------------------
const byName = (a, b) => a.name.localeCompare(b.name, 'en') || a.version.localeCompare(b.version, 'en');
const table = (list) => ['| Paket | Version | Lizenz |', '| --- | --- | --- |', ...list.sort(byName).map((p) => `| ${p.url ? `[${p.name}](${p.url})` : p.name} | ${p.version} | ${p.license} |`)].join('\n');

const manifest = JSON.parse(read('assets', 'manifest.json'));
const TYPE = { models: 'Modell', hdris: 'HDRI', textures: 'Textur', textures_hi: 'Textur' };
const assets = Object.entries(TYPE).flatMap(([group, type]) => Object.entries(manifest[group].items).map(([id, use]) => `| [${id}](https://polyhaven.com/a/${id}) | ${type} | ${use} |`));

// Gleichlautende Texte nur einmal abdrucken
const groups = new Map();
for (const p of [...npm, ...rust])
  for (const t of p.texts) {
    const text = t.replace(/\r\n?/g, '\n').replace(/[ \t]+$/gm, '').trim();
    if (!text) continue;
    const key = text.replace(/\s+/g, ' ');
    const g = groups.get(key) ?? { text, names: new Set() };
    g.names.add(`${p.name} ${p.version}`);
    groups.set(key, g);
  }
const texts = [...groups.values()].sort((a, b) => b.names.size - a.names.size);
const without = [...npm, ...rust].filter((p) => !p.texts.length).sort(byName);

const out = `# Lizenzen Dritter

Der eigene Quellcode von Sakura Vinyl steht unter der MIT-Lizenz (siehe [LICENSE](LICENSE)).
Diese Datei führt alles auf, was **nicht** darunter fällt. Sie wird mit \`npm run licenses\` erzeugt.

## Marken und Inhalte ohne freie Lizenz

- **Spotify-Logo und -Symbol** (\`public/third-party/spotify/\`): Marken der Spotify AB. Unveränderte Originaldateien
  von [developer.spotify.com](https://developer.spotify.com/documentation/design), verwendet nach den Spotify-Gestaltungsrichtlinien.
  Sie sind nicht Teil der MIT-Lizenz. Sakura Vinyl steht in keiner Verbindung zu Spotify und wird von Spotify nicht unterstützt.
- **Titelangaben und Cover von Spotify** werden nur zur Laufzeit angezeigt. Sie sind weder im Repository noch im Installer enthalten.
- **Eigene Musikdateien und eingebettete Cover** bleiben auf dem Rechner und gehören ihren jeweiligen Rechteinhabern.

## GSAP

[GSAP](https://gsap.com) steht unter der [Standard „no charge“ license](https://gsap.com/standard-license): kostenlos nutzbar,
auch kommerziell, aber keine Open-Source-Lizenz im engeren Sinn. Wer Sakura Vinyl verändert und weitergibt, muss auch diese Bedingungen einhalten.

## Bilder, Modelle und Texturen

Quelle: [Poly Haven](https://polyhaven.com), Lizenz [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/). Die Originaldateien liegen
nicht im Repository; enthalten sind nur daraus gerenderte oder umgerechnete Bilder.

| Asset | Art | Verwendung |
| --- | --- | --- |
${assets.join('\n')}

Alles Übrige ist für dieses Projekt entstanden und steht unter der MIT-Lizenz: Tempel, Pagode, Garten und Bäume, Plattenspieler,
Lampe und die übrigen Gegenstände (Blender-Skripte in \`blender/\`), die Demo-Cover (\`src/covers/\`) sowie die Demo-Musik (\`src/playback/synth.ts\`).

## Weitere Bestandteile

- **Basis Universal Transcoder** (Teil des three.js-Pakets), Binomial LLC, Apache-2.0.
- **Microsoft Edge WebView2**: Gehört zu Windows. Fehlt es, lädt der Installer das Installationsprogramm direkt von Microsoft. Es gelten Microsofts Bedingungen.

## npm-Pakete im Programm (${npm.length})

${table(npm)}

## Rust-Pakete im Programm (${rust.length})

Für Pakete unter MPL-2.0 ist der unveränderte Quellcode über die verlinkte Projektseite und [crates.io](https://crates.io) erhältlich.

${table(rust)}
${without.length ? `\nOhne eigene Lizenzdatei im Paket (es gilt die Angabe in der Tabelle): ${without.map((p) => `${p.name} ${p.version}`).join(', ')}.\n` : ''}
## Lizenztexte

${texts.map((g) => `<details>\n<summary>${[...g.names].sort().join(', ')}</summary>\n\n\`\`\`\`text\n${g.text}\n\`\`\`\`\n\n</details>`).join('\n\n')}
`;
writeFileSync(join(root, 'THIRD_PARTY_LICENSES.md'), out);
console.log(`${npm.length} npm-Pakete, ${rust.length} Rust-Pakete, ${texts.length} Lizenztexte, ${without.length} ohne Textdatei, ${(out.length / 1024).toFixed(0)} KB`);
