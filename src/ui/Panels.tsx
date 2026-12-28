import { useEffect, useRef, useState, type ReactNode } from 'react';
import { decorativeChange } from '../changer/link';
import { neutralCover } from '../covers/demo';
import { api, native, openExternal, type MonitorInfo } from '../platform/native';
import { usePlayer } from '../state/player';
import { QUALITIES, SEASONS, SOURCES, TIMES, WEATHERS, useSettings, type Settings } from '../state/settings';
import { closePanel, effectiveQuality, useUi, type Panel } from '../state/ui';
import type { Stage } from '../scene/Stage';
import { Choice, IconButton, Section, Toggle } from './controls';
import { clock, useT, type Key } from './i18n';
import { LocalLibrary, DemoLibrary } from './Library';
import { SpotifyLink, SpotifyPanel } from './SpotifyPanel';

function Sheet({ title, side = 'right', children }: { title: string; side?: 'left' | 'right'; children: ReactNode }) {
  const t = useT();
  const ref = useRef<HTMLElement>(null);
  // Tastaturbedienung beginnt im geöffneten Bereich und kehrt danach zurück
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    ref.current?.focus({ preventScroll: true });
    return () => before?.focus?.({ preventScroll: true });
  }, []);
  return (
    <aside className="sheet" data-side={side} ref={ref} tabIndex={-1} role="dialog" aria-label={title}>
      <header>
        <h2>{title}</h2>
        <IconButton icon="close" label={t('close')} onClick={closePanel} size={20} />
      </header>
      <div className="sheet-body">{children}</div>
    </aside>
  );
}

const EFFECTS: [keyof Settings['effects'], Key][] = [
  ['petals', 'fxPetals'],
  ['wind', 'fxWind'],
  ['clouds', 'fxClouds'],
  ['fog', 'fxFog'],
  ['precipitation', 'fxPrecipitation'],
  ['rainOnGlass', 'fxRainOnGlass'],
  ['dust', 'fxDust'],
  ['birds', 'fxBirds'],
  ['fireflies', 'fxFireflies'],
];

function EnvironmentPanel() {
  const t = useT();
  const { season, time, weather, lamp, effects, set, effect } = useSettings();
  return (
    <Sheet title={t('environment')}>
      <Choice label={t('season')} value={season} columns={4} options={SEASONS.map((s) => [s, t(s)] as const)} onChange={(v) => set({ season: v })} />
      <Choice label={t('time')} value={time} columns={3} options={TIMES.map((s) => [s, t(s)] as const)} onChange={(v) => set({ time: v })} />
      {time === 'auto' && <p className="help">{t('autoTime')}</p>}
      <Choice label={t('weather')} value={weather} columns={3} options={WEATHERS.map((s) => [s, t(s)] as const)} onChange={(v) => set({ weather: v })} />
      <Choice label={t('lamp')} value={lamp} options={[['auto', t('auto')], ['on', t('on')], ['off', t('off')]]} onChange={(v) => set({ lamp: v })} />
      <Section title={t('effects')}>
        {EFFECTS.map(([k, label]) => (
          <Toggle key={k} label={t(label)} checked={effects[k]} onChange={(on) => effect(k, on)} />
        ))}
      </Section>
    </Sheet>
  );
}

function Stats({ stage }: { stage: Stage | null }) {
  const t = useT();
  const { quality } = useSettings();
  const { detected, cap } = useUi();
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, []);
  if (!stage) return null;
  const s = stage.stats;
  return <p className="help">{t('qualityNow', { q: t(effectiveQuality(quality, detected, cap)), fps: Math.round(s.fps), w: s.width, h: s.height })}</p>;
}

function ViewTab({ stage }: { stage: Stage | null }) {
  const t = useT();
  const { quality, batterySaver, language, set } = useSettings();
  return (
    <>
      <Choice label={t('quality')} value={quality} columns={3} options={QUALITIES.map((q) => [q, t(q === 'auto' ? 'qualityAuto' : q)] as const)} onChange={(v) => set({ quality: v })} />
      <p className="help">{t('qualityHelp')}</p>
      <Stats stage={stage} />
      <Toggle label={t('batterySaver')} help={t('batterySaverHelp')} checked={batterySaver} disabled={!native} onChange={(on) => set({ batterySaver: on })} />
      <Choice label={t('language')} value={language} options={[['de', 'Deutsch'], ['en', 'English']]} onChange={(v) => set({ language: v })} />
    </>
  );
}

function ChangerTab() {
  const t = useT();
  const { changer, changeOn, spotifySpin, source, set } = useSettings();
  const track = usePlayer((s) => s.track);
  return (
    <>
      <Choice label={t('changer')} value={changer} options={[['normal', t('changerNormal')], ['fast', t('changerFast')], ['off', t('changerOff')]]} onChange={(v) => set({ changer: v })} />
      <p className="help">{t('changerHelp')}</p>
      <Choice label={t('changeOn')} value={changeOn} options={[['track', t('changeTrack')], ['album', t('changeAlbum')]]} onChange={(v) => set({ changeOn: v })} />
      <Toggle label={t('spotifySpin')} help={t('spotifySpinHelp')} checked={spotifySpin} onChange={(on) => set({ spotifySpin: on })} />
      <button type="button" className="button" disabled={source !== 'spotify' && !track} onClick={decorativeChange}>
        {t(source === 'spotify' ? 'spDecor' : 'demoChange')}
      </button>
    </>
  );
}

function WindowTab() {
  const t = useT();
  const { windowMode, monitor, autostart, startHidden, closeToTray, set } = useSettings();
  const [monitors, setMonitors] = useState<MonitorInfo[]>([]);
  useEffect(() => {
    if (native) void api.monitors().then(setMonitors, () => {});
  }, []);
  return (
    <>
      {!native && <p className="help">{t('onlyApp')}</p>}
      <Choice label={t('windowMode')} value={windowMode} disabled={!native} columns={2} options={[['window', t('modeWindow')], ['fullscreen', t('modeFullscreen')], ['wallpaper', t('modeWallpaper')]]} onChange={(v) => set({ windowMode: v })} />
      <p className="help">{t('wallpaperHelp')}</p>
      <label className="field">
        <span>{t('monitor')}</span>
        <select value={monitor ?? ''} disabled={!native} onChange={(e) => set({ monitor: e.target.value || null })}>
          <option value="">{t('monitorAuto')}</option>
          {monitors.map((m, i) => (
            <option key={m.id} value={m.id}>
              {`${i + 1}: ${m.width} × ${m.height}${m.primary ? `, ${t('monitorPrimary')}` : ''}`}
            </option>
          ))}
        </select>
      </label>
      <Toggle label={t('autostart')} checked={autostart} disabled={!native} onChange={(on) => set({ autostart: on })} />
      <Toggle label={t('startHidden')} checked={startHidden} disabled={!native || !autostart} onChange={(on) => set({ startHidden: on })} />
      <Toggle label={t('closeToTray')} checked={closeToTray} disabled={!native} onChange={(on) => set({ closeToTray: on })} />
      {native && (
        <button type="button" className="button" onClick={() => void api.quit()}>
          {t('quit')}
        </button>
      )}
    </>
  );
}

function AboutTab() {
  const t = useT();
  return (
    <>
      <p>
        <strong>Sakura Vinyl</strong>
        <br />
        {t('version')} {__APP_VERSION__}
      </p>
      <p>{t('about')}</p>
      <p>{t('aboutThird')}</p>
    </>
  );
}

function SettingsPanel({ stage }: { stage: Stage | null }) {
  const t = useT();
  const [tab, setTab] = useState<'view' | 'changer' | 'window' | 'about'>('view');
  const tabs = [['view', t('tabView')], ['changer', t('tabChanger')], ['window', t('tabWindow')], ['about', t('tabAbout')]] as const;
  return (
    <Sheet title={t('settings')}>
      <Tabs label={t('settings')} tabs={tabs} value={tab} onChange={setTab} />
      {tab === 'view' && <ViewTab stage={stage} />}
      {tab === 'changer' && <ChangerTab />}
      {tab === 'window' && <WindowTab />}
      {tab === 'about' && <AboutTab />}
    </Sheet>
  );
}

function Tabs<T extends string>({ label, tabs, value, onChange }: { label: string; tabs: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div className="tabs" role="tablist" aria-label={label}>
      {tabs.map(([k, text], i) => (
        <button
          key={k}
          type="button"
          role="tab"
          aria-selected={k === value}
          tabIndex={k === value ? 0 : -1}
          onClick={() => onChange(k)}
          onKeyDown={(e) => {
            const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
            if (!step) return;
            e.stopPropagation();
            const n = (i + step + tabs.length) % tabs.length;
            onChange(tabs[n]![0]);
            (e.currentTarget.parentElement?.children[n] as HTMLElement | undefined)?.focus();
          }}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function MusicPanel() {
  const t = useT();
  const { source, set } = useSettings();
  const tabs = SOURCES.map((s) => [s, t(s === 'demo' ? 'sourceDemo' : s === 'local' ? 'sourceLocal' : 'sourceSpotify')] as const);
  return (
    <Sheet title={t('music')}>
      <Tabs label={t('music')} tabs={tabs} value={source} onChange={(v) => set({ source: v })} />
      {source === 'demo' && <DemoLibrary />}
      {source === 'local' && <LocalLibrary />}
      {source === 'spotify' && <SpotifyPanel />}
    </Sheet>
  );
}

function AlbumPanel() {
  const t = useT();
  const track = usePlayer((s) => s.track);
  const source = usePlayer((s) => s.source);
  if (!track)
    return (
      <Sheet title={t('album')} side="left">
        <p>{t('nothing')}</p>
      </Sheet>
    );
  const link = track.links;
  const cover = <img className="album-cover" src={track.cover ?? neutralCover()} alt={track.album || track.title} draggable={false} />;
  return (
    <Sheet title={t('album')} side="left">
      {link?.track ? (
        <a className="plain" href={link.track} onClick={(e) => (e.preventDefault(), void openExternal(link.track!))}>
          {cover}
        </a>
      ) : (
        cover
      )}
      {!track.cover && source !== 'demo' && <p className="help">{t('noCover')}</p>}
      <h3 className="album-title">{track.title}</h3>
      <dl className="facts">
        <dt>{t('artist')}</dt>
        <dd>{track.artist || '–'}</dd>
        <dt>{t('album')}</dt>
        <dd>{track.album || '–'}</dd>
        {track.year ? (
          <>
            <dt>{t('year')}</dt>
            <dd>{track.year}</dd>
          </>
        ) : null}
        {track.duration > 0 && (
          <>
            <dt>{t('duration')}</dt>
            <dd>{clock(track.duration)}</dd>
          </>
        )}
      </dl>
      {source === 'spotify' && <SpotifyLink url={link?.track ?? null} />}
    </Sheet>
  );
}

export function Panels({ panel, stage }: { panel: Panel | null; stage: Stage | null }) {
  switch (panel) {
    case 'environment':
      return <EnvironmentPanel />;
    case 'settings':
      return <SettingsPanel stage={stage} />;
    case 'music':
      return <MusicPanel />;
    case 'album':
      return <AlbumPanel />;
    default:
      return null;
  }
}
