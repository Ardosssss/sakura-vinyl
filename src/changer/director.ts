/**
 * Verbindet Zustandsmaschine und GSAP-Zeitleiste und führt Teller und Tonarm in Ruhe.
 * Die 3D-Szene liest pro Bild nur `rig`, `oldDisc`, `newDisc` und `stack`.
 */
import { gsap } from 'gsap';
import { STACK, armYawForProgress } from '../scene/layout';
import { DURATION, JITTERS, ON_DECK, ON_STAND, buildTimeline, pullSlot, restingRig, stackPose, type Rig } from './choreography';
import { initial, target, transition, type Disc, type Effect, type Event, type State } from './machine';

export type ChangerMode = 'normal' | 'fast' | 'off';

export interface StackItem {
  jitter: number;
  cover: string | null;
}

/** Zeitraffer, wenn während eines Wechsels bereits der nächste Titel gewählt wurde. */
const HURRY = 2.4;

export class Director {
  state: State = initial;
  readonly rig: Rig = restingRig(false);
  /** Platte auf dem Teller / Hülle auf dem Ständer (bzw. die, die gerade weggeräumt wird). */
  oldDisc: Disc | null = null;
  /** Neue Platte während eines Wechsels. */
  newDisc: Disc | null = null;
  stack: StackItem[] = Array.from({ length: STACK.visible }, (_, i) => ({ jitter: i, cover: null }));
  mode: ChangerMode = 'normal';
  /** Fortschritt des Titels 0..1; bestimmt die Tonarmposition. */
  progress: () => number = () => 0;

  private tl: gsap.core.Timeline | null = null;
  private playing = false;
  private nextJitter: number = STACK.visible;
  private listeners = new Set<() => void>();

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** Laufende Zeitleiste; nur für Prüfaufnahmen. */
  get timeline(): gsap.core.Timeline | null {
    return this.tl;
  }

  get changing(): boolean {
    return this.state.type === 'changing';
  }

  request(disc: Disc): void {
    if (this.mode === 'off' && this.oldDisc?.key !== disc.key) this.dispatch({ type: 'reset', disc });
    else this.dispatch({ type: 'request', disc });
  }

  /** Setzt die Szene ohne Animation (Start, Quellenwechsel). */
  snap(disc: Disc | null): void {
    this.dispatch({ type: 'reset', disc });
  }

  /** Aktualisiert Metadaten derselben Platte, ohne einen Wechsel auszulösen. */
  relabel(disc: Disc): void {
    if (target(this.state)?.key === disc.key) return;
    if (this.state.type === 'resting') {
      this.state = { type: 'resting', disc };
      this.oldDisc = disc;
      this.emit();
    }
  }

  setMode(mode: ChangerMode): void {
    this.mode = mode;
    if (this.tl) gsap.to(this.tl, { timeScale: this.baseSpeed(), duration: 0.2, overwrite: true });
  }

  setPlaying(on: boolean): void {
    this.playing = on;
    if (!this.changing) this.settleArm();
  }

  /** Nadel anheben, zur neuen Stelle schwenken, absenken (Spulen, neuer Titel derselben Platte). */
  recue(): void {
    if (this.changing || !this.oldDisc || !this.playing) return;
    const { rig } = this;
    gsap.killTweensOf(rig, 'armLift,armYaw');
    gsap
      .timeline()
      .to(rig, { armLift: 1, duration: 0.22, ease: 'sine.out' })
      .to(rig, { armYaw: () => this.cue(), duration: 0.45, ease: 'sine.inOut' })
      .to(rig, { armLift: 0, duration: 0.28, ease: 'sine.inOut' });
  }

  /** Pro Bild: Der Arm folgt beim Abspielen der Rille. */
  tick(dt: number): void {
    const { rig } = this;
    if (this.changing || !this.playing || !this.oldDisc || rig.armLift > 0.001 || rig.speed < 0.98) return;
    rig.armYaw += (this.cue() - rig.armYaw) * Math.min(1, dt * 3);
  }

  dispose(): void {
    this.drop();
    gsap.killTweensOf(this.rig);
    this.listeners.clear();
  }

  private cue(): number {
    return armYawForProgress(this.progress());
  }

  private baseSpeed(): number {
    return this.mode === 'fast' ? DURATION.normal / DURATION.fast : 1;
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }

  private dispatch(e: Event): void {
    const { state, effects } = transition(this.state, e);
    this.state = state;
    for (const fx of effects) this.run(fx);
    this.emit();
  }

  private run(fx: Effect): void {
    const boost = (k: number) => this.tl && gsap.to(this.tl, { timeScale: this.baseSpeed() * k, duration: 0.25, overwrite: true });
    switch (fx.type) {
      case 'start':
        return this.start(fx.from, fx.to, fx.hurry);
      case 'retarget':
        this.newDisc = fx.to;
        return;
      case 'hurry':
        boost(HURRY);
        return;
      case 'relax':
        boost(1);
        return;
      case 'snap':
        this.drop();
        gsap.killTweensOf(this.rig);
        this.oldDisc = fx.disc;
        this.newDisc = null;
        this.rest();
        this.rig.armYaw = 0;
        this.rig.armLift = 1;
        this.rig.speed = 0;
        this.settleArm();
    }
  }

  /** Beendet die Zeitleiste samt Tempoänderung; diese würde eine abgelaufene Zeitleiste sonst nochmals beenden. */
  private drop(): void {
    if (!this.tl) return;
    gsap.killTweensOf(this.tl);
    this.tl.kill();
    this.tl = null;
  }

  private start(from: Disc | null, to: Disc, hurry: boolean): void {
    this.drop();
    gsap.killTweensOf(this.rig);
    this.oldDisc = from;
    this.newDisc = to;
    const slot = pullSlot(this.stack.length);
    const pulled = this.stack[slot]!;
    const land = this.nextJitter;
    this.tl = buildTimeline(this.rig, {
      hasOld: from !== null,
      stack: { count: this.stack.length, pull: pulled.jitter, land },
      cue: () => this.cue(),
      onPhase: (phase) => this.dispatch({ type: 'phase', phase }),
      onComplete: () => {
        this.stack = this.stack.filter((s) => s !== pulled);
        if (from) {
          this.stack.push({ jitter: land, cover: from.cover });
          this.nextJitter = pulled.jitter % JITTERS;
        }
        this.drop();
        this.oldDisc = this.newDisc;
        this.newDisc = null;
        this.rest();
        this.dispatch({ type: 'finished' });
        if (!this.changing) this.settleArm();
      },
    });
    this.tl.timeScale(this.baseSpeed() * (hurry ? 1.6 : 1)).play(0);
  }

  /** Nach einem Wechsel übernimmt die „alte“ Rolle die Endlage der neuen; sichtbar ändert sich nichts. */
  private rest(): void {
    const { rig } = this;
    Object.assign(rig.oldRecord, ON_DECK);
    Object.assign(rig.oldSleeve, ON_STAND);
    const slot = pullSlot(this.stack.length);
    Object.assign(rig.newSleeve, stackPose(slot, this.stack[slot]?.jitter));
    rig.settle = 0;
  }

  /** Bringt Teller und Arm in den Zustand, der zur Wiedergabe passt. */
  private settleArm(): void {
    const { rig } = this;
    gsap.killTweensOf(rig, 'speed,armLift,armYaw');
    if (this.playing && this.oldDisc) {
      gsap.to(rig, { speed: 1, duration: 1.5, ease: 'power1.inOut' });
      const cue = this.cue();
      const far = Math.abs(cue - rig.armYaw) > 0.03;
      const tl = gsap.timeline();
      if (far) tl.to(rig, { armLift: 1, duration: 0.2, ease: 'sine.out' }).to(rig, { armYaw: () => this.cue(), duration: 0.8, ease: 'sine.inOut' });
      tl.to(rig, { armLift: 0, duration: 0.45, ease: 'sine.inOut' });
    } else {
      gsap.to(rig, { armLift: 1, duration: 0.35, ease: 'sine.out' });
      // Schwungmasse: Der Teller läuft natürlich aus
      gsap.to(rig, { speed: 0, duration: 2.6, ease: 'power2.out' });
      if (!this.oldDisc) gsap.to(rig, { armYaw: 0, duration: 0.8, delay: 0.3, ease: 'sine.inOut' });
    }
  }
}
