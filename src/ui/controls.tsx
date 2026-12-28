/** Kleine Bausteine der Oberfläche. */
import { useId, type CSSProperties, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

export function IconButton({ icon, label, onClick, active, disabled, className = '', size }: { icon: IconName; label: string; onClick: () => void; active?: boolean; disabled?: boolean; className?: string; size?: number }) {
  return (
    <button type="button" className={`icon-button ${className}`} aria-label={label} title={label} aria-pressed={active} disabled={disabled} onClick={onClick}>
      <Icon name={icon} {...(size ? { size } : {})} />
    </button>
  );
}

export function Slider({ label, value, max, step, disabled, text, onChange, className = '' }: { label: string; value: number; max: number; step: number; disabled?: boolean; text?: string; onChange: (v: number) => void; className?: string }) {
  return (
    <input
      type="range"
      className={`slider ${className}`}
      aria-label={label}
      aria-valuetext={text}
      min={0}
      max={max || 1}
      step={step}
      value={Math.min(value, max || 1)}
      disabled={disabled}
      style={{ '--fill': `${max ? (Math.min(value, max) / max) * 100 : 0}%` } as CSSProperties}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

/** Auswahl einer Möglichkeit aus wenigen; Pfeiltasten funktionieren wie bei Optionsfeldern üblich. */
export function Choice<T extends string>({ label, value, options, onChange, columns, disabled }: { label: string; value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; columns?: number; disabled?: boolean }) {
  const name = useId();
  return (
    <fieldset className="choice" disabled={disabled} style={{ '--columns': columns ?? options.length } as CSSProperties}>
      <legend>{label}</legend>
      <div className="choice-options">
        {options.map(([v, text]) => (
          <label key={v}>
            <input type="radio" name={name} checked={v === value} onChange={() => onChange(v)} />
            <span>{text}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Toggle({ label, help, checked, onChange, disabled }: { label: string; help?: string; checked: boolean; onChange: (on: boolean) => void; disabled?: boolean }) {
  return (
    <label className="toggle">
      <span>
        {label}
        {help && <small>{help}</small>}
      </span>
      <input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export function Section({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="section">
      {title && <h3>{title}</h3>}
      {children}
    </section>
  );
}
