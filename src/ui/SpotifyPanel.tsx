/**
 * Spotify: Anmeldung, laufender Titel, Geräte und Warteschlange. Cover erscheinen unverändert,
 * mit 4 px Eckenradius, Logo und Verweis zurück zu Spotify (Vorgaben: docs/SPOTIFY.md).
 */
import { useCallback, useEffect, useState } from 'react';
import { decorativeChange } from '../changer/link';
import { api, native, openExternal, toError, type SpotifyDevice, type SpotifyItem, type SpotifyStatus } from '../platform/native';
import { player, setSpotifyConnected, usePlayer } from '../state/player';
import { DECOR_EVERY, useSettings } from '../state/settings';
import { showError } from '../state/ui';
import { Choice, IconButton, Section, Toggle } from './controls';
import { errorText, useT } from './i18n';

const DASHBOARD = 'https://developer.spotify.com/dashboard';

function External({ url, className, children, label }: { url: string; className?: string; children: React.ReactNode; label?: string }) {
  return (
    <a className={className} href={url} aria-label={label} onClick={(e) => (e.preventDefault(), void openExternal(url))}>
      {children}
    </a>
  );
}

/** Logo mit vorgeschriebenem Verweistext. */
export function SpotifyLink({ url }: { url: string | null }) {
  return (
    <div className="sp-link">
      <img src={`${import.meta.env.BASE_URL}third-party/spotify/logo-white.svg`} alt="Spotify" draggable={false} />
      {url && (
        <External url={url} className="button">
          LISTEN ON SPOTIFY
        </External>
      )}
    </div>
  );
}

function Connect() {
  const t = useT();
  const [status, setStatus] = useState<SpotifyStatus | null>(null);
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const code = usePlayer((s) => (s.notice.kind === 'error' ? s.notice.code : undefined));
  useEffect(() => {
    if (!native) return;
    void api.spotify.status().then((s) => {
      setStatus(s);
      if (s.clientId) setId(s.clientId);
    }, () => {});
    return () => void api.spotify.cancel().catch(() => {});
  }, []);
  if (!native) return <p className="help">{t('onlyApp')}</p>;
  const redirect = status?.redirectUri ?? 'http://127.0.0.1:43897/callback';
  const connect = async () => {
    setBusy(true);
    setError(null);
    try {
      await api.spotify.connect(id.trim());
      setSpotifyConnected(true);
    } catch (e) {
      const c = toError(e).code;
      if (c !== 'cancelled') setError(c);
      setBusy(false);
    }
  };
  return (
    <form className="connect" onSubmit={(e) => (e.preventDefault(), void connect())}>
      <img className="sp-logo" src={`${import.meta.env.BASE_URL}third-party/spotify/logo-white.svg`} alt="Spotify" draggable={false} />
      <p>{t('spPremium')}</p>
      <ol>
        <li>
          {t('spStep1')}
          <button type="button" className="button quiet" onClick={() => void openExternal(DASHBOARD)}>
            {t('spDashboard')}
          </button>
        </li>
        <li>
          {t('spStep2')}
          <span className="copy">
            <code>{redirect}</code>
            <button type="button" className="button quiet" onClick={() => void navigator.clipboard.writeText(redirect).then(() => setCopied(true), () => {})}>
              {t(copied ? 'spCopied' : 'spCopy')}
            </button>
          </span>
        </li>
        <li>
          {t('spStep3')}
          <input className="input" aria-label={t('spClientId')} placeholder={t('spClientId')} value={id} spellCheck={false} autoComplete="off" maxLength={64} disabled={busy} onChange={(e) => setId(e.target.value)} />
        </li>
      </ol>
      {(error ?? code) && !busy && <p className="warning">{errorText(t, error ?? code)}</p>}
      {busy ? (
        <div className="row">
          <p className="help">{t('spWaiting')}</p>
          <button type="button" className="button quiet" onClick={() => void api.spotify.cancel()}>
            {t('spCancel')}
          </button>
        </div>
      ) : (
        <button type="submit" className="button primary" disabled={!/^[0-9a-f]{32}$/i.test(id.trim())}>
          {t('spConnect')}
        </button>
      )}
    </form>
  );
}

function Devices() {
  const t = useT();
  const [list, setList] = useState<SpotifyDevice[] | null>(null);
  const load = useCallback(() => void api.spotify.devices().then(setList, () => setList([])), []);
  useEffect(load, [load]);
  return (
    <Section title={t('spDevices')}>
      <div className="section-tool">
        <IconButton icon="refresh" label={t('spRefresh')} size={17} onClick={load} />
      </div>
      {list && !list.length && <p className="help">{t('spNoDevices')}</p>}
      <ul className="devices">
        {list?.map((d) => (
          <li key={d.id ?? d.name}>
            <button
              type="button"
              aria-current={d.active}
              disabled={!d.id || d.restricted || d.active}
              onClick={() => {
                player.transfer(d.id!);
                setTimeout(load, 1200);
              }}
            >
              <span>{d.name}</span>
              <small>{d.type}</small>
            </button>
          </li>
        ))}
      </ul>
    </Section>
  );
}

function Queue({ track }: { track: string | undefined }) {
  const t = useT();
  const [list, setList] = useState<SpotifyItem[] | null>(null);
  useEffect(() => {
    let live = true;
    // Bei jedem Titelwechsel einmal abfragen, nicht fortlaufend
    const id = setTimeout(() => void api.spotify.queue().then((q) => live && setList(q), () => live && setList([])), 900);
    return () => ((live = false), clearTimeout(id));
  }, [track]);
  return (
    <Section title={t('spQueue')}>
      {list && !list.length && <p className="help">{t('spQueueEmpty')}</p>}
      <ul className="queue">
        {list?.slice(0, 12).map((q, i) => {
          const body = (
            <>
              {q.image && <img src={q.image} alt="" loading="lazy" draggable={false} />}
              <span>
                <strong>{q.title}</strong>
                <span>{q.artists.map((a) => a.name).join(', ')}</span>
              </span>
            </>
          );
          return <li key={`${q.uri}${i}`}>{q.url ? <External url={q.url}>{body}</External> : <span className="queue-item">{body}</span>}</li>;
        })}
      </ul>
    </Section>
  );
}

/** Dekorative Bewegung im Spotify-Modus: Drehen, Wechsel auf Knopfdruck und nach der Uhr. */
export function SpotifyDecor() {
  const t = useT();
  const { changer, spotifySpin, spotifyChange, source, set } = useSettings();
  return (
    <>
      <Toggle label={t('spotifySpin')} checked={spotifySpin} onChange={(on) => set({ spotifySpin: on })} />
      <Choice label={t('spEvery')} value={spotifyChange} disabled={changer === 'off'} options={DECOR_EVERY.map((m) => [m, m === 'off' ? t('changerOff') : t('minutes', { n: m })] as const)} onChange={(v) => set({ spotifyChange: v })} />
      <p className="help">{t('spDecorHelp')}</p>
      {source === 'spotify' && (
        <button type="button" className="button" disabled={changer === 'off'} onClick={decorativeChange}>
          {t('spDecor')}
        </button>
      )}
    </>
  );
}

function Connected() {
  const t = useT();
  const track = usePlayer((s) => s.track);
  const notice = usePlayer((s) => s.notice);
  const [expires, setExpires] = useState<number | null>(null);
  useEffect(() => void api.spotify.status().then((s) => setExpires(s.expiresAt), () => {}), []);
  const disconnect = async () => {
    await api.spotify.disconnect().catch((e: unknown) => showError(toError(e).code));
    setSpotifyConnected(false);
  };
  return (
    <>
      {notice.kind === 'error' && <p className="warning">{errorText(t, notice.code)}</p>}
      {track ? (
        <div className="sp-now">
          {track.cover && track.links?.track && (
            <External url={track.links.track} label={track.title} className="plain">
              <img src={track.cover} alt={track.album} draggable={false} />
            </External>
          )}
          <div>
            <strong>{track.title}</strong>
            <span>{track.artist}</span>
            <span>{track.album}</span>
          </div>
        </div>
      ) : (
        <p className="help">{t('spIdle')}</p>
      )}
      <SpotifyLink url={track?.links?.track ?? 'https://open.spotify.com/'} />
      <Section title={t('spDecorTitle')}>
        <SpotifyDecor />
      </Section>
      <Devices />
      <Queue track={track?.id} />
      <Section>
        <button type="button" className="button" onClick={() => void disconnect()}>
          {t('spDisconnect')}
        </button>
        <p className="help">{t('spDisconnectHelp')}</p>
        {expires && <p className="help">{t('spExpires', { d: new Date(expires * 1000).toLocaleDateString(document.documentElement.lang) })}</p>}
      </Section>
    </>
  );
}

export function SpotifyPanel() {
  const connected = usePlayer((s) => s.spotifyConnected);
  return connected ? <Connected /> : <Connect />;
}
