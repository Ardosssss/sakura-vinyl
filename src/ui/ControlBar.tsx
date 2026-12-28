import { useEffect, useRef, useState } from 'react';
import { decorativeChange } from '../changer/link';
import { neutralCover } from '../covers/demo';
import { isFullscreen, setFullscreen } from '../platform/shell';
import { positionNow } from '../playback/types';
import { player, usePlayer } from '../state/player';
import { useSettings } from '../state/settings';
import { togglePanel, useUi } from '../state/ui';
import { clock, useT } from './i18n';
import { IconButton, Slider } from './controls';

/** Laufende Position, viermal pro Sekunde und nur solange die Leiste sichtbar ist. */
export function usePosition(active: boolean): number {
  const [pos, setPos] = useState(() => positionNow(usePlayer.getState()));
  useEffect(() => {
    if (!active) return;
    const read = () => setPos(positionNow(usePlayer.getState()));
    read();
    const id = setInterval(read, 250);
    const off = usePlayer.subscribe(read);
    return () => (clearInterval(id), off());
  }, [active]);
  return pos;
}

function Progress({ active }: { active: boolean }) {
  const t = useT();
  const duration = usePlayer((s) => s.track?.duration ?? 0);
  const seekable = usePlayer((s) => s.can.seek);
  const pos = usePosition(active);
  // Beim Ziehen zählt der Regler, erst beim Loslassen wird gespult
  const [drag, setDrag] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const change = (v: number) => {
    setDrag(v);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      player.seek(v);
      setDrag(null);
    }, 180);
  };
  const shown = drag ?? pos;
  return (
    <div className="progress">
      <span>{clock(shown)}</span>
      <Slider label={t('position')} value={shown} max={duration} step={1} disabled={!seekable || !duration} text={`${clock(shown)} / ${clock(duration)}`} onChange={change} />
      <span>{clock(duration)}</span>
    </div>
  );
}

function Volume() {
  const t = useT();
  const source = usePlayer((s) => s.source);
  const can = usePlayer((s) => s.can.volume);
  const own = useSettings((s) => s.volume);
  const remote = usePlayer((s) => s.volume);
  const v = source === 'spotify' ? remote : own;
  const before = useRef(0.6);
  const mute = () => {
    if (v > 0) before.current = v;
    player.volume(v > 0 ? 0 : before.current);
  };
  return (
    <div className="volume">
      <IconButton icon={v > 0 ? 'volume' : 'muted'} label={v > 0 ? t('mute') : t('unmute')} onClick={mute} disabled={!can} />
      <Slider label={t('volume')} value={v} max={1} step={0.01} disabled={!can} text={`${Math.round(v * 100)} %`} onChange={player.volume} />
    </div>
  );
}

export function ControlBar({ visible }: { visible: boolean }) {
  const t = useT();
  const track = usePlayer((s) => s.track);
  const playing = usePlayer((s) => s.playing);
  const loading = usePlayer((s) => s.loading);
  const source = usePlayer((s) => s.source);
  const can = usePlayer((s) => s.can);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const panel = useUi((s) => s.panel);
  const animated = useSettings((s) => s.changer !== 'off');
  const full = isFullscreen(useSettings((s) => s.windowMode), useUi((s) => s.domFullscreen));
  return (
    <div className="bar" data-visible={visible} role="toolbar" aria-label={t('controls')} inert={!visible}>
      <button type="button" className="now" onClick={() => togglePanel(track ? 'album' : 'music')}>
        {track && <img src={track.cover ?? neutralCover()} alt="" draggable={false} />}
        <span className="now-text">
          <strong title={track?.title}>{track?.title ?? t('nothing')}</strong>
          <span title={track?.artist}>{track ? track.artist : t('nothingHint')}</span>
        </span>
        {source === 'spotify' && track && <img className="sp-icon" src={`${import.meta.env.BASE_URL}third-party/spotify/icon-white.svg`} alt="Spotify" draggable={false} />}
      </button>
      <div className="transport">
        <div className="buttons">
          <IconButton icon="shuffle" label={t('shuffle')} active={shuffle} disabled={!can.shuffle} onClick={() => player.shuffle(!shuffle)} size={19} />
          <IconButton icon="previous" label={t('previous')} disabled={!can.previous} onClick={player.previous} />
          <IconButton className={loading ? 'main busy' : 'main'} icon={playing ? 'pause' : 'play'} label={playing ? t('pause') : t('play')} disabled={!track && source !== 'spotify'} onClick={player.toggle} size={26} />
          <IconButton icon="next" label={t('next')} disabled={!can.next} onClick={player.next} />
          <span className="repeat" data-mode={repeat}>
            <IconButton
              icon="repeat"
              label={t(repeat === 'off' ? 'repeatOff' : repeat === 'all' ? 'repeatAll' : 'repeatOne')}
              active={repeat !== 'off'}
              disabled={!can.repeat}
              onClick={() => player.repeat(repeat === 'off' ? 'all' : repeat === 'all' ? 'one' : 'off')}
              size={19}
            />
          </span>
        </div>
        <Progress active={visible} />
      </div>
      <div className="tools">
        <Volume />
        {source === 'spotify' && <IconButton icon="record" label={t('spDecor')} disabled={!animated} onClick={decorativeChange} />}
        <IconButton icon="music" label={t('music')} active={panel === 'music'} onClick={() => togglePanel('music')} />
        <IconButton icon="environment" label={t('environment')} active={panel === 'environment'} onClick={() => togglePanel('environment')} />
        <IconButton icon="settings" label={t('settings')} active={panel === 'settings'} onClick={() => togglePanel('settings')} />
        <IconButton icon={full ? 'exitFullscreen' : 'fullscreen'} label={full ? t('exitFullscreen') : t('fullscreen')} onClick={() => setFullscreen(!full)} />
      </div>
    </div>
  );
}
