import { Plus, Trash2 } from "lucide-react";
import { useEffect, type ButtonHTMLAttributes, type ReactNode } from "react";

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cx("rounded-2xl border border-slate-200/80 bg-white shadow-[0_1px_2px_rgba(15,23,42,.04)]", className)}>{children}</div>;
}

export function CardHead({ title, sub, right }: { title: ReactNode; sub?: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-slate-100 px-5 py-3.5">
      <div>
        <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
        {sub && <p className="mt-0.5 text-xs text-slate-500">{sub}</p>}
      </div>
      {right}
    </div>
  );
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "ghost" | "soft" | "danger"; size?: "sm" | "md" };
export function Button({ variant = "soft", size = "md", className, ...p }: BtnProps) {
  const v = {
    primary: "bg-brand-500 text-white hover:bg-brand-600 shadow-sm shadow-brand-500/20",
    soft: "bg-white text-slate-700 border border-slate-200 hover:bg-slate-50 hover:border-slate-300",
    ghost: "text-slate-600 hover:bg-slate-100",
    danger: "bg-white text-rose-600 border border-rose-200 hover:bg-rose-50",
  }[variant];
  const s = size === "sm" ? "h-8 px-3 text-xs gap-1.5" : "h-10 px-4 text-sm gap-2";
  return (
    <button
      {...p}
      className={cx("inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-xl font-medium transition disabled:cursor-not-allowed disabled:opacity-50", v, s, className)}
    />
  );
}

export function Badge({ tone = "slate", children, className }: { tone?: "slate" | "amber" | "blue" | "green" | "rose"; children: ReactNode; className?: string }) {
  const t = {
    slate: "bg-slate-100 text-slate-600",
    amber: "bg-amber-50 text-amber-700 ring-amber-200",
    blue: "bg-brand-50 text-brand-700 ring-brand-100",
    green: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    rose: "bg-rose-50 text-rose-700 ring-rose-200",
  }[tone];
  return <span className={cx("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ring-1 ring-inset ring-transparent", t, className)}>{children}</span>;
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { id: T; label: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
      {items.map((it) => (
        <button
          key={it.id}
          onClick={() => onChange(it.id)}
          className={cx(
            "rounded-lg px-3 py-1.5 text-sm font-medium transition",
            value === it.id ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800",
          )}
        >
          {it.label}
        </button>
      ))}
    </div>
  );
}

export const inputCls =
  "h-10 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-800 outline-none transition placeholder:text-slate-400 focus:border-brand-500 focus:ring-4 focus:ring-brand-500/10";

export function Labeled({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-medium text-slate-500">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[11px] text-slate-400">{hint}</span>}
    </label>
  );
}

/* ---------------------------------------------------------------- 편집 가능한 표 (설정용) */

export interface Col<R> {
  key: keyof R & string;
  label: string;
  type?: "text" | "number" | "bool";
  width?: string;
  placeholder?: string;
}

export function EditableTable<R extends Record<string, unknown>>({
  rows, cols, onChange, blank, empty,
}: { rows: R[]; cols: Col<R>[]; onChange: (r: R[]) => void; blank: R; empty?: string }) {
  const set = (i: number, k: keyof R, v: unknown) => onChange(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  return (
    <div className="overflow-hidden rounded-xl border border-slate-200">
      <table className="w-full text-sm">
        <thead className="bg-slate-50 text-left text-xs text-slate-500">
          <tr>
            {cols.map((c) => (
              <th key={c.key} className="px-3 py-2 font-medium" style={{ width: c.width }}>{c.label}</th>
            ))}
            <th className="w-10" />
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 && (
            <tr><td colSpan={cols.length + 1} className="px-3 py-6 text-center text-sm text-slate-400">{empty ?? "항목이 없습니다"}</td></tr>
          )}
          {rows.map((r, i) => (
            <tr key={i} className="group hover:bg-slate-50/60">
              {cols.map((c) => (
                <td key={c.key} className="px-2 py-1">
                  {c.type === "bool" ? (
                    <input type="checkbox" className="ml-1 h-4 w-4 accent-brand-500" checked={r[c.key] !== false}
                      onChange={(e) => set(i, c.key, e.target.checked)} />
                  ) : (
                    <input
                      className="h-8 w-full rounded-lg border border-transparent bg-transparent px-2 outline-none hover:border-slate-200 focus:border-brand-500 focus:bg-white"
                      type={c.type === "number" ? "number" : "text"}
                      step="any"
                      placeholder={c.placeholder}
                      value={(r[c.key] as string | number | null) ?? ""}
                      onChange={(e) => set(i, c.key, c.type === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value)}
                    />
                  )}
                </td>
              ))}
              <td className="pr-2 text-right">
                <button className="rounded-lg p-1.5 text-slate-300 opacity-0 transition hover:bg-rose-50 hover:text-rose-500 group-hover:opacity-100"
                  onClick={() => onChange(rows.filter((_, j) => j !== i))} title="삭제">
                  <Trash2 size={15} />
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <button onClick={() => onChange([...rows, { ...blank }])}
        className="flex w-full items-center justify-center gap-1.5 border-t border-dashed border-slate-200 py-2 text-xs font-medium text-slate-500 hover:bg-slate-50 hover:text-brand-600">
        <Plus size={14} /> 행 추가
      </button>
    </div>
  );
}

export function Toast({ msg, tone = "green", onClose }: { msg: string; tone?: "green" | "rose"; onClose: () => void }) {
  useEffect(() => {
    const t = setTimeout(onClose, tone === "rose" ? 7000 : 3500);
    return () => clearTimeout(t);
  }, [msg]);
  return (
    <div className="pop fixed bottom-6 left-1/2 z-50 -translate-x-1/2">
      <div className={cx("flex items-center gap-3 rounded-xl px-4 py-3 text-sm font-medium text-white shadow-lg", tone === "green" ? "bg-slate-900" : "bg-rose-600")}>
        {msg}
        <button onClick={onClose} className="text-white/60 hover:text-white">닫기</button>
      </div>
    </div>
  );
}
