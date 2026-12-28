import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { neutralCover } from '../covers/demo';
import { native, pickFolder } from '../platform/native';
import type { TrackInfo } from '../playback/types';
import { player, usePlayer } from '../state/player';
import { useSettings } from '../state/settings';
import { showError } from '../state/ui';
import { IconButton, Section, Toggle } from './controls';
import { clock, errorText, useT } from './i18n';

const ROW = 54;

/** Trefferliste über Titel, Interpret und Album; alle Wörter müssen vorkommen. */
export function filterTracks(tracks: TrackInfo[], query: string): TrackInfo[] {
  const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return tracks;
  return tracks.filter((t) => {
    const text = fold(`${t.title} ${t.artist} ${t.album}`);
    return words.every((w) => text.includes(w));
  });
}

/** Titelliste; zeichnet nur sichtbare Zeilen, damit auch grosse Sammlungen flüssig bleiben. */
function TrackList({ tracks }: { tracks: TrackInfo[] }) {
  const t = useT();
  const current = usePlayer((s) => s.track?.id);
  const box = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ top: 0, height: 600 });
  useEffect(() => {
    const el = box.current!;
    const read = () => setView({ top: el.scrollTop, height: el.clientHeight });
    const ro = new ResizeObserver(read);
    ro.observe(el);
    el.addEventListener('scroll', read, { passive: true });
    const i = tracks.findIndex((x) => x.id === current);
    if (i > 4) el.scrollTop = (i - 2) * ROW;
    read();
    return () => (ro.disconnect(), el.removeEventListener('scroll', read));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- nur beim Öffnen zum laufenden Titel springen
  }, []);
  const from = Math.max(0, Math.floor(view.top / ROW) - 3);
  const to = Math.min(tracks.length, Math.ceil((view.top + view.height) / ROW) + 3);
  return (
    <div className="tracks" ref={box}>
      <ul style={{ height: tracks.length * ROW }}>
        {tracks.slice(from, to).map((x, i) => (
          <li key={x.id} style={{ transform: `translateY(${(from + i) * ROW}px)` }}>
            <button type="button" aria-current={x.id === current} title={`${x.title} – ${x.artist}`} onClick={() => player.play(x.id)}>
              <img src={x.cover ?? neutralCover()} alt="" loading="lazy" draggable={false} />
              <span>
                <strong>{x.title}</strong>
                <span>{[x.artist, x.album].filter(Boolean).join(', ')}</span>
              </span>
              <time>{x.duration ? clock(x.duration) : ''}</time>
            </button>
          </li>
        ))}
      </ul>
      {!tracks.length && <p className="help">{t('searchNone')}</p>}
    </div>
  );
}

export function DemoLibrary() {
  const t = useT();
  const tracks = usePlayer((s) => s.tracks);
  return (
    <>
      <p className="help">{t('demoAbout')}</p>
      <TrackList tracks={tracks} />
    </>
  );
}

export function LocalLibrary() {
  const t = useT();
  const { folders, systemMedia, set } = useSettings();
  const tracks = usePlayer((s) => s.tracks);
  const notice = usePlayer((s) => s.notice);
  const playing = usePlayer((s) => s.track);
  const [query, setQuery] = useState('');
  const deferred = useDeferredValue(query);
  const hits = useMemo(() => filterTracks(tracks, deferred), [tracks, deferred]);
  if (!native) return <p className="help">{t('onlyApp')}</p>;
  const add = async () => {
    const f = await pickFolder().catch(() => (showError('unknown'), null));
    if (f && !folders.includes(f)) set({ folders: [...folders, f] });
  };
  return (
    <>
      <Toggle label={t('systemMedia')} help={t('systemMediaHelp')} checked={systemMedia} onChange={(on) => set({ systemMedia: on })} />
      {systemMedia ? (
        !playing && <p className="help">{t('systemMediaNone')}</p>
      ) : (
        <>
          {!folders.length && <p className="help">{t('localEmpty')}</p>}
          <Section>
            {folders.map((f) => (
              <div className="folder" key={f}>
                <span title={f}>{f}</span>
                <IconButton icon="close" label={`${t('removeFolder')}: ${f}`} size={16} onClick={() => set({ folders: folders.filter((x) => x !== f) })} />
              </div>
            ))}
            <div className="row">
              <button type="button" className="button" onClick={() => void add()}>
                {t('addFolder')}
              </button>
              {folders.length > 0 && (
                <button type="button" className="button quiet" disabled={notice.kind === 'busy'} onClick={player.rescan}>
                  {t('rescan')}
                </button>
              )}
            </div>
          </Section>
          {notice.kind === 'busy' && <p className="help">{t('scanning', { n: notice.count ?? 0 })}</p>}
          {notice.kind === 'error' && <p className="warning">{errorText(t, notice.code)}</p>}
          {folders.length > 0 && notice.kind === 'idle' && !tracks.length && <p className="help">{t('localNone')}</p>}
          {tracks.length > 0 && (
            <>
              <input className="input" type="search" placeholder={t('search')} aria-label={t('search')} value={query} onChange={(e) => setQuery(e.target.value)} />
              <TrackList tracks={hits} />
            </>
          )}
        </>
      )}
    </>
  );
}
