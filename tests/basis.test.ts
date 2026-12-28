import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';
import { patchBasis } from '../scripts/basis-csp';

const lib = new URL('../node_modules/three/examples/jsm/libs/basis/', import.meta.url);
const source = readFileSync(new URL('basis_transcoder.js', lib), 'utf8');
const wasmBinary = readFileSync(new URL('basis_transcoder.wasm', lib));

/** Führt den Transcoder abgeschottet aus; `strict` verbietet dynamischen Code wie die CSP der App. */
async function transcode(code: string, file: string, strict: boolean): Promise<{ info: number[]; data: Uint8Array }> {
  const context = vm.createContext({ wasmBinary, console, performance, TextDecoder, setTimeout, clearTimeout }, { codeGeneration: { strings: !strict, wasm: true } });
  const make = vm.runInContext(`${code}\n;BASIS`, context) as (o: object) => Promise<Record<string, any>>;
  const basis = await make({ wasmBinary });
  basis.initializeBasis();
  const f = new basis.KTX2File(new Uint8Array(readFileSync(new URL(`../public/plates/${file}`, import.meta.url))));
  try {
    expect(f.isValid()).toBe(true);
    expect(f.startTranscoding()).toBeTruthy();
    const level = f.getImageLevelInfo(2, 0, 0);
    const BC7 = 6;
    const data = new Uint8Array(f.getImageTranscodedSizeInBytes(2, 0, 0, BC7));
    expect(f.transcodeImage(data, 2, 0, 0, BC7, 0, -1, -1)).toBeTruthy();
    return { info: [f.getWidth(), f.getHeight(), f.getLevels(), level.origWidth, level.origHeight], data };
  } finally {
    f.close();
    f.delete();
  }
}

describe('Texturdekoder ohne dynamischen Code', () => {
  it.each(['spring_bg_sky.ktx2', 'spring_bg_lantern.ktx2'])('%s ergibt dasselbe wie das Original', async (file) => {
    const a = await transcode(source, file, false);
    const b = await transcode(patchBasis(source), file, true);
    expect(b.info).toEqual(a.info);
    expect(b.data.length).toBeGreaterThan(1000);
    expect(Buffer.compare(Buffer.from(a.data), Buffer.from(b.data))).toBe(0);
  });
  it('das Original scheitert unter denselben Regeln (Gegenprobe)', async () => {
    await expect(transcode(source, 'spring_bg_sky.ktx2', true)).rejects.toThrow(/code generation/i);
  });
  it('meldet eine unbekannte Fassung', () => {
    expect(() => patchBasis('var x = 1;')).toThrow(/nicht gefunden/);
  });
});
