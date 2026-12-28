import { useCallback, useEffect, useRef, useState } from 'react';
import { director } from './changer/link';
import { api } from './platform/native';
import { isFullscreen, revealWindow, setFullscreen } from './platform/shell';
import type { Spot } from './scene/room/Room';
import { SceneCanvas } from './scene/SceneCanvas';
import type { Stage } from './scene/Stage';
import { detect } from './scene/quality';
import { player, usePlayer } from './state/player';
import { useSettings } from './state/settings';
import { closePanel, effectiveQuality, togglePanel, useUi } from './state/ui';
import { ControlBar } from './ui/ControlBar';
import { errorText, useT } from './ui/i18n';
import { Panels } from './ui/Panels';
import { SpotifyArtwork } from './ui/SpotifyArtwork';

const IDLE = 3000;
/** Bei Bedienung mit der Tastatur bleibt die Leiste länger stehen. */
const IDLE_KEYS = 10_000;

/** Weckt die Oberfläche bei Eingaben und lässt sie nach drei Sekunden Ruhe verschwinden. */
function useIdle(): void {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let x = -1;
    let y = -1;
    let typed = -IDLE_KEYS;
    const sleep = () => {
      const s = useUi.getState();
      // Offene Bereiche, Mauszeiger über der Leiste und Bedienung mit der Tastatur halten sie sichtbar
      const keys = performance.now() - typed < IDLE_KEYS && document.querySelector('.bar :focus-visible');
      const busy = s.panel || keys || document.querySelector('.bar:hover');
      if (busy) timer = setTimeout(sleep, 800);
      else useUi.setState({ awake: false });
    };
    const wake = () => {
      clearTimeout(timer);
      timer = setTimeout(sleep, IDLE);
      if (!useUi.getState().awake) useUi.setState({ awake: true });
    };
    const move = (e: PointerEvent) => {
      // Chrome meldet Bewegungen auch bei ruhender Maus, wenn sich darunter etwas ändert
      if (e.clientX === x && e.clientY === y) return;
      x = e.clientX;
      y = e.clientY;
      typed = -IDLE_KEYS;
      wake();
    };
    const key = () => {
      typed = performance.now();
      wake();
    };
    addEventListener('pointermove', move);
    addEventListener('pointerdown', wake);
    addEventListener('keydown', key);
    return () => {
      clearTimeout(timer);
      removeEventListener('pointermove', move);
      removeEventListener('pointerdown', wake);
      removeEventListener('keydown', key);
    };
  }, []);
}

function useShortcuts(): void {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      const s = useSettings.getState();
      const el = e.target as HTMLElement;
      if (e.key === 'Escape') {
        if (useUi.getState().panel) closePanel();
        else if (isFullscreen(s.windowMode, false)) setFullscreen(false);
        return;
      }
      if (el.matches('input:not([type=checkbox], [type=radio], [type=range]), select, textarea')) return;
      const volume = (d: number) => player.volume(Math.min(1, Math.max(0, (s.source === 'spotify' ? usePlayer.getState().volume : s.volume) + d)));
      const arrows = !el.matches('input, [role=tab]');
      switch (e.key) {
        case ' ':
          if (el.matches('button, input, a')) return;
          player.toggle();
          break;
        case 'ArrowRight':
          if (!arrows) return;
          player.next();
          break;
        case 'ArrowLeft':
          if (!arrows) return;
          player.previous();
          break;
        case 'ArrowUp':
          if (!arrows) return;
          volume(0.05);
          break;
        case 'ArrowDown':
          if (!arrows) return;
          volume(-0.05);
          break;
        case 'f':
        case 'F11':
          setFullscreen(!isFullscreen(s.windowMode, useUi.getState().domFullscreen));
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    addEventListener('keydown', down);
    return () => removeEventListener('keydown', down);
  }, []);
}

/** Beschriftung neben dem Mauszeiger, sobald ein Gegenstand anklickbar ist. */
function HoverLabel({ spot, lampOn }: { spot: Spot; lampOn: boolean }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const playing = usePlayer((s) => s.playing);
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const el = ref.current;
      if (!el) return;
      const right = e.clientX + el.offsetWidth + 30 > innerWidth;
      el.style.transform = `translate(${right ? e.clientX - el.offsetWidth - 14 : e.clientX + 18}px, ${Math.min(e.clientY + 20, innerHeight - 40)}px)`;
      el.style.opacity = '1';
    };
    addEventListener('pointermove', move);
    return () => removeEventListener('pointermove', move);
  }, []);
  const text = { lamp: lampOn ? t('hoverLampOff') : t('hoverLampOn'), cover: t('hoverCover'), deck: playing ? t('pause') : t('play'), stack: t('hoverStack'), window: t('hoverWindow') }[spot];
  return (
    <div className="hover-label" ref={ref} aria-hidden="true">
      {text}
    </div>
  );
}

export function App() {
  const t = useT();
  const [stage, setStage] = useState<Stage | null>(null);
  const [failed, setFailed] = useState(false);
  /** Zählt die Neuaufbauten der Szene nach einem verlorenen Grafikkontext. */
  const [build, setBuild] = useState(0);
  const losses = useRef<number[]>([]);
  const revealed = useRef(false);
  const [hover, setHover] = useState<Spot | null>(null);
  const quality = useSettings((s) => s.quality);
  const lamp = useSettings((s) => s.lamp);
  const hintSeen = useSettings((s) => s.hintSeen);
  const { panel, awake, error, detected, cap, visible } = useUi();
  const wallpaper = useSettings((s) => s.windowMode) === 'wallpaper';
  useIdle();
  useShortcuts();

  const ready = useCallback((s: Stage) => {
    setStage(s);
    if (!revealed.current) revealWindow();
    revealed.current = true;
    if (import.meta.env.DEV) Object.assign(window, { __sakura: { stage: s, useSettings, usePlayer, useUi, player, director } });
    void api
      .hardware()
      .catch(() => null)
      .then((hw) => useUi.setState({ detected: detect(hw, s.renderer) }));
  }, []);
  const fail = useCallback((e: unknown) => {
    console.error(e);
    setFailed(true);
    revealWindow();
  }, []);

  const lost = useCallback(() => {
    const now = performance.now();
    losses.current = [...losses.current.filter((t) => now - t < 600_000), now];
    if (losses.current.length > 4) return fail(new Error('Grafikkontext wiederholt verloren'));
    console.warn('Grafikkontext verloren, die Szene wird neu aufgebaut');
    setStage(null);
    setHover(null);
    // Dem Treiber einen Moment geben, bevor eine neue Zeichenfläche entsteht
    setTimeout(() => setBuild((n) => n + 1), 1500);
  }, [fail]);

  const click = (spot: Spot) => {
    if (spot === 'lamp') useSettings.getState().set({ lamp: stage && stage.lampOn ? 'off' : 'on' });
    else if (spot === 'deck') player.toggle();
    else togglePanel(spot === 'cover' ? 'album' : spot === 'stack' ? 'music' : 'environment');
  };

  const showBar = (awake || !!panel) && !!stage && !wallpaper;
  return (
    <main className="app" data-idle={!awake && !panel}>
      {!failed && (
        <SceneCanvas
          key={build}
          quality={effectiveQuality(quality, detected, cap)}
          active={visible}
          interactive={!wallpaper}
          highPerformance={quality === 'high' || quality === 'ultra'}
          onReady={ready}
          onError={fail}
          onLost={lost}
          onSpot={click}
          onHover={setHover}
        />
      )}
      {stage && <SpotifyArtwork stage={stage} covered={panel === 'album'} bar={showBar} />}
      <div className="curtain" data-open={!!stage || failed} aria-hidden={!!stage}>
        <p>{t('loading')}</p>
      </div>
      {failed && (
        <div className="failure" role="alert">
          <h1>{t('failTitle')}</h1>
          <p>{t('failText')}</p>
        </div>
      )}
      {stage && !wallpaper && hover && !panel && <HoverLabel key={hover} spot={hover} lampOn={stage.lampOn && lamp !== 'off'} />}
      {!wallpaper && <Panels panel={panel} stage={stage} />}
      {error && (
        <p className="toast" role="status">
          {errorText(t, error)}
        </p>
      )}
      {stage && !hintSeen && !wallpaper && !panel && (
        <div className="hint" role="note">
          <p>{t('hint')}</p>
          <button type="button" className="button" onClick={() => useSettings.getState().set({ hintSeen: true })}>
            {t('hintOk')}
          </button>
        </div>
      )}
      <ControlBar visible={showBar} />
    </main>
  );
}
