import type { CSSProperties, ReactNode } from "react";
import { cn } from "../utils/cn";

export function Panel({
  title,
  right,
  children,
  className,
}: {
  title?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("hud-panel", className)}>
      {title && (
        <header className="flex items-center justify-between border-b border-white/5 px-3 pb-1.5 pt-2">
          <h3 className="acc-glow font-display text-[10px] font-bold tracking-[0.24em] text-[color:var(--acc)]">
            {title}
          </h3>
          {right}
        </header>
      )}
      <div className="p-3">{children}</div>
    </section>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
  format,
  unit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
  format?: (v: number) => string;
  unit?: string;
}) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="block select-none">
      <div className="mb-1 flex items-baseline justify-between">
        <span className="text-[11px] font-semibold tracking-[0.14em] text-slate-400">{label}</span>
        <span className="font-display text-[11px] tabular-nums text-[color:var(--acc)]">
          {format ? format(value) : value}
          {unit && <span className="ml-0.5 text-slate-500">{unit}</span>}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={label}
        style={{ "--fill": `${pct}%` } as CSSProperties}
        onChange={(e) => onChange(parseFloat(e.target.value))}
      />
    </label>
  );
}

export function Toggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="group flex w-full items-center justify-between py-0.5"
    >
      <span className="text-[11px] font-semibold tracking-[0.14em] text-slate-400 group-hover:text-slate-200">
        {label}
      </span>
      <span
        className={cn(
          "relative h-4 w-8 shrink-0 rounded-full border transition-colors",
          value
            ? "border-[color:var(--acc)] bg-[color:var(--acc)]/25"
            : "border-white/15 bg-white/5"
        )}
      >
        <span
          className={cn(
            "absolute top-[2px] left-[2px] h-[10px] w-[10px] rounded-full transition-all",
            value
              ? "translate-x-[16px] bg-[color:var(--acc)] shadow-[0_0_8px_var(--acc)]"
              : "translate-x-0 bg-slate-500"
          )}
        />
      </span>
    </button>
  );
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div>
      {label && (
        <div className="mb-1 text-[11px] font-semibold tracking-[0.14em] text-slate-400">{label}</div>
      )}
      <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
        {options.map((o) => (
          <button
            key={o.value}
            type="button"
            onClick={() => onChange(o.value)}
            className={cn("seg-btn", value === o.value && "seg-btn-active")}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function ActionBtn({
  children,
  onClick,
  tone = "acc",
  className,
  title,
}: {
  children: ReactNode;
  onClick: () => void;
  tone?: "acc" | "acc2" | "danger" | "ghost";
  className?: string;
  title?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={cn(
        "flex items-center justify-center gap-1.5 border px-2 py-1.5 font-display text-[10px] font-bold tracking-[0.16em] transition-all active:scale-95",
        tone === "acc" &&
          "border-[color:var(--acc)]/60 bg-[color:var(--acc)]/10 text-[color:var(--acc)] hover:bg-[color:var(--acc)]/25 hover:shadow-[0_0_16px_color-mix(in_srgb,var(--acc)_45%,transparent)]",
        tone === "acc2" &&
          "border-[color:var(--acc2)]/60 bg-[color:var(--acc2)]/10 text-[color:var(--acc2)] hover:bg-[color:var(--acc2)]/25 hover:shadow-[0_0_16px_color-mix(in_srgb,var(--acc2)_45%,transparent)]",
        tone === "danger" &&
          "border-[color:var(--danger)]/60 bg-[color:var(--danger)]/10 text-[color:var(--danger)] hover:bg-[color:var(--danger)]/25 hover:shadow-[0_0_16px_color-mix(in_srgb,var(--danger)_45%,transparent)]",
        tone === "ghost" && "border-white/15 bg-white/5 text-slate-300 hover:bg-white/10",
        className
      )}
    >
      {children}
    </button>
  );
}

export function KeyCap({ k }: { k: string }) {
  return <kbd className="keycap">{k}</kbd>;
}

export function IconBtn({
  children,
  onClick,
  label,
  active,
  className,
}: {
  children: ReactNode;
  onClick: () => void;
  label: string;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "flex h-8 items gap-1.5 border px-2 text-[10px] font-bold tracking-[0.14em] transition-all active:scale-95",
        active
          ? "border-[color:var(--acc)]/70 bg-[color:var(--acc)]/15 text-[color:var(--acc)]"
          : "border-white/15 bg-white/5 text-slate-300 hover:border-[color:var(--acc)]/50 hover:text-[color:var(--acc)]",
        className
      )}
    >
      {children}
    </button>
  );
}