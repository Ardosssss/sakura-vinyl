/**
 * Kodiert .render/pack/*.rgba nach KTX2 (UASTC/ETC1S, Mipmaps, Zstandard) unter public/plates
 * und schreibt public/plates/index.json mit den Skalen der Lichtanteile.
 *
 *   node scripts/encode-plates.mjs [Filter …]     z. B. spring_ sky_ tex_
 *
 * Bereits aktuelle Dateien werden übersprungen. Mehrere Bilder werden parallel kodiert.
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';

const PACK = new URL('../.render/pack/', import.meta.url);
const OUT = new URL('../public/plates/', import.meta.url);

/** Kodierung je Bildart: grosse Tageslichtanteile hochwertig, dunkle Anteile sparsam. */
function settings(name, kind) {
  const small = /_(moon|lantern)$/.test(name);
  const srgb = kind === 'srgb';
  const common = { isKTX2File: true, generateMipmap: true, isPerceptual: kind !== 'data', isSetKTX2SRGBTransferFunc: srgb };
  if (small) return { ...common, isUASTC: false, qualityLevel: 200, compressionLevel: 2 };
  return { ...common, isUASTC: true, uastcLDRQualityLevel: 1, needSupercompression: true, enableRDO: true, rdoQualityLevel: kind === 'data' ? 1.6 : 1.1 };
}

/** Blockkomprimierte Texturen brauchen durch 4 teilbare Masse; Zeilen und Spalten werden dafür minimal gestreckt. */
function fit4(src, w, h) {
  const width = Math.ceil(w / 4) * 4;
  const height = Math.ceil(h / 4) * 4;
  if (width === w && height === h) return { width, height, data: src };
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const s = (Math.floor(((y + 0.5) * h) / height) * w + Math.floor(((x + 0.5) * w) / width)) * 4;
      data.set(src.subarray(s, s + 4), (y * width + x) * 4);
    }
  return { width, height, data };
}

if (isMainThread) {
  const filters = process.argv.slice(2);
  await mkdir(OUT, { recursive: true });
  const names = (await readdir(PACK)).filter((f) => f.endsWith('.rgba')).map((f) => f.slice(0, -5));
  const todo = [];
  for (const n of names) {
    if (filters.length && !filters.some((f) => n.includes(f))) continue;
    const src = await stat(new URL(`${n}.rgba`, PACK));
    const dst = await stat(new URL(`${n}.ktx2`, OUT)).catch(() => null);
    if (!dst || dst.mtimeMs < src.mtimeMs) todo.push(n);
  }
  const workers = Math.min(todo.length, Number(process.env.SV_JOBS) || Math.max(1, Math.floor(availableParallelism() / 5)));
  await Promise.all(
    Array.from({ length: workers }, async () => {
      for (let n; (n = todo.shift()); ) {
        const t = Date.now();
        // Eigener Worker je Bild: gibt den WASM-Speicher danach vollständig frei
        const size = await new Promise((ok, no) => new Worker(fileURLToPath(import.meta.url), { workerData: n, stdout: true }).once('message', ok).once('error', no));
        console.log(`${n}  ${(size / 1048576).toFixed(2)} MB  ${((Date.now() - t) / 1000).toFixed(0)} s`);
      }
    }),
  );
  const index = JSON.parse(await readFile(new URL('index.json', OUT), 'utf8').catch(() => '{}'));
  for (const n of names) {
    if (!(await stat(new URL(`${n}.ktx2`, OUT)).catch(() => null))) continue;
    index[n] = JSON.parse(await readFile(new URL(`${n}.json`, PACK), 'utf8')).scale;
  }
  await writeFile(new URL('index.json', OUT), JSON.stringify(Object.fromEntries(Object.entries(index).sort()), null, 1) + '\n');
} else {
  const { encodeToKTX2 } = await import('ktx2-encoder');
  const n = workerData;
  const meta = JSON.parse(await readFile(new URL(`${n}.json`, PACK), 'utf8'));
  const { kind } = meta;
  const { width, height, data } = fit4(new Uint8Array(await readFile(new URL(`${n}.rgba`, PACK))), meta.width, meta.height);
  const ktx = await encodeToKTX2(data, { ...settings(n, kind), imageDecoder: async (b) => ({ width, height, data: b }) });
  await writeFile(new URL(`${n}.ktx2`, OUT), ktx);
  parentPort.postMessage(ktx.byteLength);
}
