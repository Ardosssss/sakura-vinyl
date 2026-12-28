import { render, toWav, type Piece } from './synth';

self.onmessage = (e: MessageEvent<{ id: string; piece: Piece }>) => {
  const wav = toWav(render(e.data.piece));
  (self as unknown as Worker).postMessage({ id: e.data.id, wav }, [wav]);
};
