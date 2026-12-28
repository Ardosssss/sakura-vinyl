import type { RepeatMode } from './types';

/** Reihenfolge der Titel mit Shuffle und Wiederholung – ohne Bezug zu Audio oder Oberfläche. */
export class Queue {
  private order: number[] = [];
  private at = 0;
  shuffle = false;
  repeat: RepeatMode = 'all';

  constructor(
    private ids: string[] = [],
    private random: () => number = Math.random,
  ) {
    this.rebuild(ids[0]);
  }

  get current(): string | null {
    const i = this.order[this.at];
    return i === undefined ? null : (this.ids[i] ?? null);
  }

  /** Neue Titelliste; der laufende Titel bleibt ausgewählt, falls er noch existiert. */
  replace(ids: string[]): void {
    const cur = this.current;
    this.ids = ids;
    this.rebuild(cur && ids.includes(cur) ? cur : ids[0]);
  }

  setShuffle(on: boolean): void {
    this.shuffle = on;
    this.rebuild(this.current ?? undefined);
  }

  select(id: string): boolean {
    const i = this.ids.indexOf(id);
    if (i < 0) return false;
    if (this.shuffle) this.rebuild(id);
    else this.at = i;
    return true;
  }

  /** Nächster Titel. `auto`: Titel ist zu Ende (dann gilt „Titel wiederholen“). */
  next(auto = false): string | null {
    if (!this.ids.length) return null;
    if (auto && this.repeat === 'one') return this.current;
    if (this.at + 1 < this.order.length) this.at++;
    else if (auto && this.repeat === 'off') return null;
    else if (this.shuffle) {
      // Neue Runde: nicht direkt mit dem eben gespielten Titel beginnen
      const last = this.current;
      this.rebuild(undefined);
      if (this.current === last && this.order.length > 1) this.order.push(this.order.shift()!);
      this.at = 0;
    } else this.at = 0;
    return this.current;
  }

  previous(): string | null {
    if (!this.ids.length) return null;
    this.at = (this.at - 1 + this.order.length) % this.order.length;
    return this.current;
  }

  private rebuild(first: string | undefined): void {
    this.order = this.ids.map((_, i) => i);
    const f = first === undefined ? -1 : this.ids.indexOf(first);
    if (!this.shuffle) {
      this.at = Math.max(0, f);
      return;
    }
    for (let i = this.order.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j]!, this.order[i]!];
    }
    if (f >= 0) {
      this.order.splice(this.order.indexOf(f), 1);
      this.order.unshift(f);
    }
    this.at = 0;
  }
}
