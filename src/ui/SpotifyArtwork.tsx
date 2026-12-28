/**
 * Spotify-Cover auf dem Holzständer. Es bleibt ein gewöhnliches, unverändertes Bild: quadratisch,
 * ohne Perspektive, Beschnitt, Überlagerung oder Animation, mit Verweis zu Spotify und Logo.
 * `covered`: Ein Bereich würde das Cover verdecken, dann wird es ganz ausgeblendet.
 * `bar`: Die Steuerleiste ist offen und zeigt Titel und Logo selbst.
 */
import { useEffect, useState } from 'react';
import { director } from '../changer/link';
import { openExternal } from '../platform/native';
import type { Stage } from '../scene/Stage';
import { usePlayer } from '../state/player';

export function SpotifyArtwork({ stage, covered, bar }: { stage: Stage; covered: boolean; bar: boolean }) {
  const track = usePlayer((s) => (s.source === 'spotify' ? s.track : null));
  const [rect, setRect] = useState(() => stage.sleeveRect());
  const [moving, setMoving] = useState(director.changing);
  useEffect(() => {
    const read = () => setRect(stage.sleeveRect());
    read();
    const offs = [stage.onLayout(read), director.subscribe(() => setMoving(director.changing))];
    return () => offs.forEach((off) => void off());
  }, [stage]);
  const url = track?.links?.track;
  if (!track || !url || covered) return null;
  const open = (e: React.MouseEvent) => (e.preventDefault(), void openExternal(url));
  return (
    <div className="sp-stand" style={{ left: rect.x, top: rect.y, width: rect.size }}>
      {/* Während eines dekorativen Plattenwechsels ist der Ständer leer */}
      {track.cover && (
        <a href={url} onClick={open} style={{ height: rect.size, visibility: moving ? 'hidden' : 'visible' }}>
          <img src={track.cover} width={rect.size} height={rect.size} alt={`${track.title}, ${track.artist}`} draggable={false} />
        </a>
      )}
      <a href={url} onClick={open} className="sp-caption" style={{ visibility: bar ? 'hidden' : 'visible' }}>
        <img src={`${import.meta.env.BASE_URL}third-party/spotify/icon-white.svg`} alt="Spotify" draggable={false} />
        <span>
          <strong>{track.title}</strong>
          {track.artist}
        </span>
      </a>
    </div>
  );
}
