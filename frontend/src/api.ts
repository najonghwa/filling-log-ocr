export type Status = "ok" | "fixed" | "ditto" | "warn" | "empty";

export interface Field {
  raw: string;
  value: string;
  status: Status;
  note: string;
  suggestion: string;
  candidates: string[];
  source: string;
}

export const ROW_KEYS = ["sn", "tw", "gw", "nw", "p_after", "p_before", "worker"] as const;
export type RowKey = (typeof ROW_KEYS)[number];
export type DraftRow = Record<RowKey, Field> & { check: string };

export interface Draft {
  header: Record<string, Field>;
  rows: (DraftRow | null)[];
  checklist: Field[];
  remark: Field;
  target: number | null;
  engine: string;
}

export interface Values {
  header: Record<string, string>;
  rows: (Record<RowKey, string> | null)[];
  checklist: string[];
  remark: string;
}

export interface OcrResult {
  draft: Draft;
  messages: string[];
  issues: number;
  has_frame: boolean;
}

export interface PageInfo {
  id: string;
  name: string;
  width: number;
  height: number;
}

export interface Settings {
  workers: { 이름: string; 사용: boolean; 별칭: string }[];
  products: { 제품명: string; 고객사: string; "기준충전량(kg)": number | null; "허용오차(kg)": number | null }[];
  cans: { "S/N": string; 메모: string }[];
  checklist: { 번호: number; 항목: string; 기준: string; 최소: number | null; 최대: number | null }[];
  sn_prefix: string;
  sn_digits: number;
  calc_tolerance: number;
  pressure_min: number;
  pressure_max: number;
  ocr_score_threshold: number;
  name_match_high: number;
  name_match_low: number;
  engine: "local" | "hybrid" | "ai";
  model: string;
  excel_path: string;
  has_api_key: boolean;
  env_api_key: boolean;
  engine_labels: Record<string, string>;
  api_key?: string;
}

export type Rec = Record<string, string | number | null>;

async function req<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  if (!r.ok) {
    let msg = `${r.status}`;
    try {
      const j = await r.json();
      msg = typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error(msg), { status: r.status });
  }
  return r.json();
}

const json = (body: unknown, method = "POST"): RequestInit => ({
  method,
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(body),
});

export const api = {
  upload(files: File[]) {
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f));
    return req<PageInfo[]>("/api/upload", { method: "POST", body: fd });
  },
  ocr: (id: string) => req<OcrResult>(`/api/pages/${id}/ocr`, { method: "POST" }),
  imageUrl: (id: string) => `/api/pages/${id}/image`,
  cropUrl: (id: string, key: string, v = 0) => `/api/pages/${id}/crop/${key}?v=${v}`,
  async save(id: string, values: Values, force: boolean) {
    const r = await fetch(`/api/pages/${id}/save`, json({ values, force }));
    const j = await r.json();
    if (r.status === 409) return { saved: false as const, issues: j.issues as string[], duplicates: j.duplicates as string[] };
    if (!r.ok) throw new Error(j.detail ?? "저장 실패");
    return { saved: true as const, log_id: j.log_id as string };
  },
  remove: (id: string) => fetch(`/api/pages/${id}`, { method: "DELETE" }),
  records: () => req<{ cans: Rec[]; logs: Rec[]; file: string }>("/api/records"),
  settings: () => req<Settings>("/api/settings"),
  saveSettings: (s: Partial<Settings>) => req<Settings>("/api/settings", json(s, "PUT")),
  nameMatch: (text: string, workers: Settings["workers"]) =>
    req<{ name: string; score: number }[]>("/api/name-match", json({ text, workers })),
  async importCans(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    return req<string[]>("/api/import-cans", { method: "POST", body: fd });
  },
  async templateCheck(file: File) {
    const fd = new FormData();
    fd.append("file", file);
    const r = await fetch("/api/template-check", { method: "POST", body: fd });
    if (!r.ok) throw new Error((await r.json()).detail);
    return URL.createObjectURL(await r.blob());
  },
};

/** 칸 값 → 숫자. 끝 '?'는 무시, 중간 '?'면 null (서버 num_of 와 동일) */
export function numOf(v: string | undefined | null): number | null {
  let s = (v ?? "").trim().replace(/\?+$/, "");
  if (!s || s.includes("?")) return null;
  s = s.replace(/[Oo]/g, "0").replace(/[lI|]/g, "1").replace(",", ".");
  const m = s.match(/-?\d+(\.\d+)?/);
  return m ? parseFloat(m[0]) : null;
}

export const DITTO = "〃";

/** 〃 를 윗줄 값으로 (화면 표시·남은 확인 수 계산용) */
export function resolveRows(rows: Values["rows"]): Values["rows"] {
  const out = rows.map((r) => (r ? { ...r } : null));
  for (const k of ["p_after", "p_before", "worker"] as RowKey[]) {
    let prev: string | null = null;
    for (const r of out) {
      if (!r) continue;
      if (r[k].trim() === DITTO && prev !== null) r[k] = prev;
      prev = r[k];
    }
  }
  return out;
}
