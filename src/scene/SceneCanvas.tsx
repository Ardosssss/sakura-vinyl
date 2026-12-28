/** Bindet die Szene in React ein: Zeichenfläche, Takt, Grössenanpassung und Anklicken der Objekte. */
import { useCursor } from '@react-three/drei';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import { useEffect, useRef, useState } from 'react';
import { PCFShadowMap } from 'three';
import type { Quality } from '../state/settings';
import type { Spot } from './room/Room';
import { Stage } from './Stage';

const LOAD_LIMIT = 180_000;

interface Props {
  quality: Quality;
  /** Unsichtbare Fenster zeichnen nicht. */
  active: boolean;
  /** Bei geöffneten Menüs reagieren die Gegenstände nicht. */
  interactive: boolean;
  highPerformance: boolean;
  onReady: (stage: Stage) => void;
  onError: (e: unknown) => void;
  /** Der Grafikkontext ging verloren, etwa nach einem Treiberneustart. Die Szene muss neu entstehen. */
  onLost: () => void;
  onSpot: (spot: Spot) => void;
  onHover: (spot: Spot | null) => void;
}

export function SceneCanvas(props: Props) {
  return (
    <Canvas
      flat
      frameloop="never"
      dpr={1}
      shadows={{ enabled: true, type: PCFShadowMap }}
      gl={{ antialias: false, alpha: false, stencil: false, depth: false, powerPreference: props.highPerformance ? 'high-performance' : 'default' }}
      style={{ position: 'absolute', inset: 0 }}
    >
      <World {...props} />
    </Canvas>
  );
}

function World({ quality, active, interactive, onReady, onError, onLost, onSpot, onHover }: Props) {
  const gl = useThree((s) => s.gl);
  const set = useThree((s) => s.set);
  const size = useThree((s) => s.size);
  const [stage] = useState(() => new Stage(gl));
  const [ready, setReady] = useState(false);
  const [hover, setHover] = useState<Spot | null>(null);
  const press = useRef<Spot | null>(null);
  const callbacks = useRef({ onReady, onError });
  useCursor(!!hover && interactive);

  useEffect(() => {
    Object.assign(stage.room.camera, { manual: true });
    set({ camera: stage.room.camera as never });
    let gone = false;
    // Ein hängender Hilfsprozess meldet keinen Fehler; ohne Frist bliebe der Ladebildschirm für immer stehen
    const deadline = setTimeout(() => callbacks.current.onError(new Error('Zeitlimit beim Laden der Szene')), LOAD_LIMIT);
    stage.load().finally(() => clearTimeout(deadline)).then(
      () => {
        if (gone) return;
        setReady(true);
        callbacks.current.onReady(stage);
      },
      (e: unknown) => callbacks.current.onError(e),
    );
    return () => {
      gone = true;
      clearTimeout(deadline);
    };
  }, [stage, set]);

  useEffect(() => {
    const el = gl.domElement;
    el.addEventListener('webglcontextlost', onLost);
    return () => el.removeEventListener('webglcontextlost', onLost);
  }, [gl, onLost]);

  useEffect(() => stage.setQuality(quality), [stage, quality]);

  useEffect(() => {
    const apply = () => stage.resize(size.width, size.height, window.devicePixelRatio);
    apply();
    // Wechsel auf einen Monitor mit anderer Skalierung
    const dpr = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dpr.addEventListener('change', apply);
    return () => dpr.removeEventListener('change', apply);
  }, [stage, size]);

  useEffect(() => {
    if (!ready || !active) return;
    let id = 0;
    const loop = (now: number) => {
      id = requestAnimationFrame(loop);
      stage.tick(now);
    };
    id = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(id);
  }, [stage, ready, active]);

  const spot = interactive ? hover : null;
  useEffect(() => {
    stage.room.hover = spot;
    onHover(spot);
  }, [stage, spot, onHover]);

  const at = (e: ThreeEvent<MouseEvent>) => stage.room.spotOf(e.object);
  return (
    <primitive
      object={stage.room.scene}
      dispose={null}
      onPointerMove={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        setHover(interactive ? at(e) : null);
      }}
      onPointerLeave={() => setHover(null)}
      onPointerDown={(e: ThreeEvent<PointerEvent>) => {
        e.stopPropagation();
        press.current = e.button === 0 ? at(e) : null;
      }}
      onClick={(e: ThreeEvent<MouseEvent>) => {
        e.stopPropagation();
        const s = at(e);
        if (interactive && s && s === press.current) onSpot(s);
      }}
    />
  );
}
