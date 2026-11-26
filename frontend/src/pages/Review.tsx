import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle, CheckCircle2, ChevronDown, FileUp, Loader2, Maximize2, Minimize2, Save, ScanLine, Sparkles,
  Trash2, Wand2, X, XCircle, ArrowDownToLine,
} from "lucide-react";
import { api, DITTO, numOf, resolveRows, ROW_KEYS, type Draft, type Field, type RowKey, type Settings, type Values } from "../api";
import { Badge, Button, Card, CardHead, cx, Toast } from "../ui";

type PState = "idle" | "ocr" | "done" | "error" | "saved";
interface Page {
  id: string;
  name: string;
  state: PState;
  draft?: Draft;
  values?: Values;
  messages: string[];
  error?: string;
  hasFrame?: boolean;
  logId?: string;
}

const ROW_LABEL: Record<RowKey, string> = {
  sn: "S/N", tw: "T.W (kg)", gw: "G.W (kg)", nw: "N.W (kg)", p_after: "조립 후 압력", p_before: "충전 전 압력", worker: "작업자",
};
const HEADER: [string, string][] = [
  ["date", "날짜"], ["item", "제품명 (ITEM)"], ["customer", "고객사"], ["filling_weight", "Filling Weight"],
  ["batch", "Batch No"], ["lot", "Lot No"], ["total", "총 충전량 (kg)"],
];

function initValues(d: Draft): Values {
  return {
    header: Object.fromEntries(Object.entries(d.header).map(([k, f]) => [k, f.value])),
    rows: d.rows.map((r) => (r ? (Object.fromEntries(ROW_KEYS.map((k) => [k, r[k].value])) as Record<RowKey, string>) : null)),
    checklist: d.checklist.map((f) => f.value),
    remark: d.remark.value,
  };
}

/** 저장 전 확인이 필요한 칸 목록 (〃 는 윗줄 값으로 풀어서 판단) */
function openIssues(v: Values): string[] {
  const out: string[] = [];
  for (const [k, l] of HEADER) if ((v.header[k] ?? "").includes("?")) out.push(`h.${k}|${l}`);
  for (const k of ["p02", "p03", "p05"]) if ((v.header[k] ?? "").includes("?")) out.push(`h.${k}|Particle`);
  const rr = resolveRows(v.rows);
  rr.forEach((r, i) => {
    if (!r) return;
    for (const k of ROW_KEYS) {
      if (r[k].includes("?") || r[k].trim() === DITTO) out.push(`r${i}.${k}|${i + 1}번 ${ROW_LABEL[k]}`);
    }
  });
  v.checklist.forEach((c, i) => c.includes("?") && out.push(`c${i}|점검 ${i + 2}`));
  if (v.remark.includes("?")) out.push("remark|Remark");
  return out;
}

export default function Review({ settings, goSettings }: { settings: Settings | null; goSettings: () => void }) {
  const [pages, setPages] = useState<Page[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [toast, setToast] = useState<{ msg: string; tone?: "green" | "rose" } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const patch = (id: string, p: Partial<Page>) => setPages((ps) => ps.map((x) => (x.id === id ? { ...x, ...p } : x)));
  const cur = pages.find((p) => p.id === sel) ?? null;

  async function addFiles(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    try {
      const info = await api.upload(files);
      const np: Page[] = info.map((i) => ({ id: i.id, name: i.name, state: "idle", messages: [] }));
      setPages((ps) => [...ps, ...np]);
      if (!sel && np[0]) setSel(np[0].id);
      setToast({ msg: `${np.length}장 추가됨${files.some((f) => f.name.toLowerCase().endsWith(".pdf")) ? " (PDF는 페이지별로 나눔)" : ""}` });
    } catch (e) {
      setToast({ msg: String((e as Error).message), tone: "rose" });
    } finally {
      setBusy(false);
    }
  }

  const runOcr = useCallback(async (id: string) => {
    patch(id, { state: "ocr", error: undefined });
    try {
      const r = await api.ocr(id);
      patch(id, { state: "done", draft: r.draft, values: initValues(r.draft), messages: r.messages, hasFrame: r.has_frame });
    } catch (e) {
      patch(id, { state: "error", error: (e as Error).message });
    }
  }, []);

  async function runAll() {
    for (const p of pages.filter((p) => p.state === "idle" || p.state === "error")) {
      setSel(p.id);
      await runOcr(p.id);
    }
  }

  async function remove(id: string) {
    await api.remove(id);
    setPages((ps) => ps.filter((p) => p.id !== id));
    if (sel === id) setSel(pages.find((p) => p.id !== id)?.id ?? null);
  }

  const noWorkers = settings && !settings.workers.some((w) => w.이름 && w.사용 !== false);

  return (
    <div
      className="min-h-full"
      onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
      onDragLeave={(e) => e.currentTarget === e.target && setDrag(false)}
      onDrop={(e) => { e.preventDefault(); setDrag(false); addFiles([...e.dataTransfer.files]); }}
    >
      <input ref={fileRef} type="file" multiple hidden accept=".pdf,.png,.jpg,.jpeg,.bmp,.tif,.tiff"
        onChange={(e) => { addFiles([...(e.target.files ?? [])]); e.target.value = ""; }} />

      <header className="flex flex-wrap items-center justify-between gap-4 px-8 pb-4 pt-7">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">일지 판독 · 검수</h1>
          <p className="mt-1 text-sm text-slate-500">사진·스캔·PDF를 올리면 칸별로 읽고, 애매한 글자는 <b className="text-amber-600">?</b>로 표시합니다.</p>
        </div>
        <div className="flex gap-2">
          {pages.some((p) => p.state === "idle" || p.state === "error") && (
            <Button onClick={runAll} disabled={busy || pages.some((p) => p.state === "ocr")}>
              <ScanLine size={16} /> 전체 판독 ({pages.filter((p) => p.state === "idle" || p.state === "error").length})
            </Button>
          )}
          <Button variant="primary" onClick={() => fileRef.current?.click()} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" /> : <FileUp size={16} />} 일지 올리기
          </Button>
        </div>
      </header>

      {noWorkers && (
        <div className="mx-8 mb-4 flex items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-800">
          <span className="flex items-center gap-2"><AlertTriangle size={16} /> 작업자 명단이 비어 있습니다. 명단을 넣으면 손글씨 이름을 가장 비슷한 사람으로 맞춰 줍니다.</span>
          <Button size="sm" onClick={goSettings}>명단 입력</Button>
        </div>
      )}

      {pages.length === 0 ? (
        <div className="px-8 pb-10">
          <button onClick={() => fileRef.current?.click()}
            className={cx("flex h-[52vh] w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed transition",
              drag ? "border-brand-500 bg-brand-50" : "border-slate-300 bg-white hover:border-brand-500/60 hover:bg-brand-50/30")}>
            <div className="grid h-16 w-16 place-items-center rounded-2xl bg-brand-50 text-brand-500"><FileUp size={30} /></div>
            <div className="mt-5 text-lg font-semibold text-slate-800">충진일지를 끌어다 놓거나 클릭해서 선택</div>
            <div className="mt-1.5 text-sm text-slate-500">PDF (여러 페이지 가능) · JPG · PNG · 여러 파일 한 번에</div>
            <div className="mt-6 flex gap-6 text-xs text-slate-400">
              <span>① 바깥 테두리로 칸 위치를 찾고</span><span>② 칸마다 읽은 뒤</span><span>③ 검산·명단 대조로 ? 표시</span>
            </div>
          </button>
        </div>
      ) : (
        <>
          <Queue pages={pages} sel={sel} onSel={setSel} onRemove={remove} />
          {cur && (
            <Workspace
              key={cur.id}
              page={cur}
              settings={settings}
              onRun={() => runOcr(cur.id)}
              onChange={(values) => patch(cur.id, { values })}
              onSaved={(logId) => {
                patch(cur.id, { state: "saved", logId });
                setToast({ msg: `엑셀에 저장했습니다 · ${logId}` });
                const next = pages.find((p) => p.id !== cur.id && p.state !== "saved");
                if (next) setSel(next.id);
              }}
              onError={(msg) => setToast({ msg, tone: "rose" })}
            />
          )}
        </>
      )}
      {drag && pages.length > 0 && (
        <div className="pointer-events-none fixed inset-0 z-40 grid place-items-center bg-brand-500/10 backdrop-blur-[1px]">
          <div className="rounded-2xl bg-white px-8 py-6 text-lg font-semibold text-brand-600 shadow-xl">여기에 놓아서 추가</div>
        </div>
      )}
      {toast && <Toast msg={toast.msg} tone={toast.tone} onClose={() => setToast(null)} />}
    </div>
  );
}

/* ====================================================================== 대기열 */

function Queue({ pages, sel, onSel, onRemove }: { pages: Page[]; sel: string | null; onSel: (id: string) => void; onRemove: (id: string) => void }) {
  return (
    <div className="flex gap-3 overflow-x-auto px-8 pb-4">
      {pages.map((p) => {
        const left = p.values ? openIssues(p.values).length : 0;
        return (
          <div key={p.id} onClick={() => onSel(p.id)}
            className={cx("group relative flex w-60 shrink-0 cursor-pointer items-center gap-3 rounded-2xl border bg-white p-2.5 pr-3 transition",
              sel === p.id ? "border-brand-500 ring-4 ring-brand-500/10" : "border-slate-200 hover:border-slate-300")}>
            <img src={api.imageUrl(p.id)} className="h-14 w-11 rounded-lg border border-slate-100 object-cover object-top" />
            <div className="min-w-0 flex-1">
              <div className="truncate text-sm font-medium text-slate-800" title={p.name}>{p.name}</div>
              <div className="mt-1">
                {p.state === "idle" && <Badge>대기</Badge>}
                {p.state === "ocr" && <Badge tone="blue"><Loader2 size={11} className="animate-spin" /> 판독 중</Badge>}
                {p.state === "error" && <Badge tone="rose"><XCircle size={11} /> 실패</Badge>}
                {p.state === "done" && (left ? <Badge tone="amber">확인 {left}칸</Badge> : <Badge tone="green"><CheckCircle2 size={11} /> 확인 완료</Badge>)}
                {p.state === "saved" && <Badge tone="green"><CheckCircle2 size={11} /> 저장됨</Badge>}
              </div>
            </div>
            <button onClick={(e) => { e.stopPropagation(); onRemove(p.id); }}
              className="absolute right-1.5 top-1.5 rounded-md p-1 text-slate-300 opacity-0 hover:bg-slate-100 hover:text-slate-600 group-hover:opacity-100" title="목록에서 빼기">
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ====================================================================== 작업 영역 */

function Workspace({ page, settings, onRun, onChange, onSaved, onError }: {
  page: Page; settings: Settings | null; onRun: () => void; onChange: (v: Values) => void;
  onSaved: (logId: string) => void; onError: (m: string) => void;
}) {
  const [zoom, setZoom] = useState(false);
  const [confirm, setConfirm] = useState<{ issues: string[]; duplicates: string[] } | null>(null);
  const [saving, setSaving] = useState(false);
  const { draft, values } = page;
  const issues = useMemo(() => (values ? openIssues(values) : []), [values]);
  const workers = settings?.workers.filter((w) => w.이름 && w.사용 !== false).map((w) => w.이름) ?? [];
  const tol = settings?.calc_tolerance ?? 0.02;

  if (page.state === "idle" || page.state === "ocr" || page.state === "error") {
    return (
      <div className="grid grid-cols-12 gap-6 px-8 pb-10">
        <Card className="col-span-5 overflow-hidden"><img src={api.imageUrl(page.id)} className="w-full" /></Card>
        <Card className="col-span-7 flex flex-col items-center justify-center p-10 text-center">
          {page.state === "ocr" ? (
            <>
              <Loader2 size={36} className="animate-spin text-brand-500" />
              <div className="mt-4 font-semibold text-slate-800">판독 중입니다</div>
              <div className="mt-1 text-sm text-slate-500">로컬 OCR 몇 초 · AI 보완 시 수십 초 더 걸릴 수 있습니다</div>
            </>
          ) : (
            <>
              <div className="grid h-14 w-14 place-items-center rounded-2xl bg-brand-50 text-brand-500"><ScanLine size={28} /></div>
              <div className="mt-4 text-lg font-semibold text-slate-800">{page.name}</div>
              {page.error && <div className="mt-3 max-w-md rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-700">{page.error}</div>}
              <div className="mt-1 text-sm text-slate-500">{settings?.engine_labels[settings.engine]}</div>
              <Button variant="primary" className="mt-6" onClick={onRun}><ScanLine size={16} /> {page.error ? "다시 판독" : "판독 시작"}</Button>
            </>
          )}
        </Card>
      </div>
    );
  }
  if (!draft || !values) return null;

  const setH = (k: string, v: string) => onChange({ ...values, header: { ...values.header, [k]: v } });
  const setR = (i: number, k: RowKey, v: string) =>
    onChange({ ...values, rows: values.rows.map((r, j) => (j === i && r ? { ...r, [k]: v } : r)) });

  function applyAll() {
    if (!draft || !values) return;
    const nv: Values = structuredClone(values);
    for (const [k, f] of Object.entries(draft.header)) if (f.suggestion && nv.header[k]?.includes("?")) nv.header[k] = f.suggestion;
    draft.rows.forEach((r, i) => {
      if (!r || !nv.rows[i]) return;
      for (const k of ROW_KEYS) if (r[k].suggestion && nv.rows[i]![k].includes("?")) nv.rows[i]![k] = r[k].suggestion;
    });
    onChange(nv);
  }

  function jumpNext() {
    const first = issues[0]?.split("|")[0];
    const el = first && document.querySelector<HTMLInputElement>(`[data-k="${first}"]`);
    if (el) { el.scrollIntoView({ block: "center", behavior: "smooth" }); el.focus(); }
  }

  async function save(force: boolean) {
    if (!values) return;
    setSaving(true);
    try {
      const r = await api.save(page.id, values, force);
      if (r.saved) { setConfirm(null); onSaved(r.log_id); }
      else setConfirm({ issues: r.issues, duplicates: r.duplicates });
    } catch (e) {
      onError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const suggestions = draft.rows.some((r, i) => r && ROW_KEYS.some((k) => r[k].suggestion && values.rows[i]?.[k].includes("?")))
    || Object.entries(draft.header).some(([k, f]) => f.suggestion && values.header[k]?.includes("?"));
  const resolved = resolveRows(values.rows);
  const rowsFilled = values.rows.filter(Boolean).length;
  const totalNw = resolved.reduce((a, r) => a + (r ? numOf(r.nw) ?? 0 : 0), 0);

  return (
    <div className="px-8 pb-16">
      {/* 상단 작업 바 */}
      <div className="sticky top-0 z-20 -mx-8 mb-5 border-b border-slate-200 bg-slate-50/85 px-8 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center gap-3">
          <div className="mr-auto min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate font-semibold text-slate-900">{page.name}</span>
              <Badge>{draft.engine}</Badge>
              {page.state === "saved" && <Badge tone="green"><CheckCircle2 size={11} /> 저장됨</Badge>}
            </div>
            <div className="mt-0.5 truncate text-xs text-slate-500">{page.messages.join(" · ")}</div>
          </div>
          <div className={cx("flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold",
            issues.length ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700")}>
            {issues.length ? <><AlertTriangle size={16} /> 확인 필요 {issues.length}칸</> : <><CheckCircle2 size={16} /> 모두 확인됨</>}
          </div>
          {issues.length > 0 && <Button onClick={jumpNext}><ArrowDownToLine size={16} /> 다음 칸으로</Button>}
          {suggestions && <Button onClick={applyAll}><Wand2 size={16} /> 추정값 모두 적용</Button>}
          <Button variant="ghost" onClick={onRun} title="다시 판독 (수정 내용은 사라짐)"><ScanLine size={16} /></Button>
          <Button variant="primary" onClick={() => save(false)} disabled={saving}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} 엑셀에 저장
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-12 gap-6">
        {/* 원본 */}
        <div className={cx(zoom ? "col-span-12" : "col-span-12 xl:col-span-5")}>
          <Card className="sticky top-24 overflow-hidden">
            <div className="flex items-center justify-between border-b border-slate-100 px-4 py-2.5 text-xs text-slate-500">
              <span className="font-medium text-slate-700">원본</span>
              <button onClick={() => setZoom((z) => !z)} className="flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-slate-100">
                {zoom ? <><Minimize2 size={13} /> 줄이기</> : <><Maximize2 size={13} /> 크게 보기</>}
              </button>
            </div>
            <div className={cx("overflow-auto bg-slate-100", zoom ? "max-h-[85vh]" : "max-h-[calc(100vh-9rem)]")}>
              <img src={api.imageUrl(page.id)} className="w-full" />
            </div>
          </Card>
        </div>

        {/* 입력 */}
        <div className={cx("space-y-5", zoom ? "col-span-12" : "col-span-12 xl:col-span-7")}>
          <Legend />
          <Card>
            <CardHead title="기본 정보" />
            <div className="grid grid-cols-2 gap-x-4 gap-y-3 p-5 md:grid-cols-4">
              {HEADER.map(([k, l]) => (
                <div key={k} className={k === "filling_weight" ? "col-span-2" : ""}>
                  <FieldInput dk={`h.${k}`} label={l} field={draft.header[k]} value={values.header[k] ?? ""} onChange={(v) => setH(k, v)} />
                </div>
              ))}
            </div>
          </Card>

          <Card>
            <CardHead title="충전 내역" sub={`${rowsFilled}캔 · N.W 합계 ${totalNw.toFixed(2)} kg${draft.target ? ` · 기준 ${draft.target} kg/캔` : ""}`} />
            <div className="divide-y divide-slate-100">
              {draft.rows.map((r, i) => {
                const v = values.rows[i];
                if (!r || !v) return null;
                const rv = resolved[i]!;
                const tw = numOf(rv.tw), gw = numOf(rv.gw), nw = numOf(rv.nw);
                const diff = tw !== null && gw !== null && nw !== null ? gw - tw - nw : null;
                return (
                  <div key={i} className="p-5">
                    <div className="mb-3 flex items-center gap-3">
                      <span className="grid h-7 w-7 place-items-center rounded-lg bg-slate-900 text-xs font-bold text-white">{i + 1}</span>
                      {diff === null ? <Badge>검산 대기</Badge>
                        : Math.abs(diff) <= tol ? <Badge tone="green"><CheckCircle2 size={11} /> 검산 일치 · {gw!.toFixed(2)} − {tw!.toFixed(2)} = {(gw! - tw!).toFixed(2)}</Badge>
                          : <Badge tone="rose"><XCircle size={11} /> 검산 불일치 {diff > 0 ? "+" : ""}{diff.toFixed(2)} kg</Badge>}
                    </div>
                    {page.hasFrame && (
                      <div className="mb-3 overflow-hidden rounded-xl border border-slate-200 bg-white">
                        <img src={api.cropUrl(page.id, `row${i}`)} className="w-full" />
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-3 md:grid-cols-4 2xl:grid-cols-7">
                      {ROW_KEYS.map((k) => (
                        <FieldInput key={k} dk={`r${i}.${k}`} label={ROW_LABEL[k]} field={r[k]} value={v[k]}
                          onChange={(x) => setR(i, k, x)} list={k === "worker" ? workers : undefined}
                          resolved={v[k].trim() === DITTO ? rv[k] : undefined} mono={k !== "worker"} />
                      ))}
                    </div>
                  </div>
                );
              })}
              {rowsFilled === 0 && <div className="p-8 text-center text-sm text-slate-400">충전 표에서 값을 찾지 못했습니다.</div>}
            </div>
          </Card>

          <Extra draft={draft} values={values} settings={settings} onChange={onChange} hasFrame={!!page.hasFrame} id={page.id} />
        </div>
      </div>

      {confirm && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-900/30 backdrop-blur-sm" onClick={() => setConfirm(null)}>
          <div className="pop w-[460px] rounded-2xl bg-white p-6 shadow-2xl" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-amber-50 text-amber-600"><AlertTriangle size={20} /></div>
              <div className="text-lg font-semibold text-slate-900">확인이 남아 있어요</div>
            </div>
            {confirm.issues.length > 0 && (
              <div className="mt-4 text-sm text-slate-600">
                <div className="mb-2 font-medium">아직 ? 가 있는 칸 {confirm.issues.length}개</div>
                <div className="flex flex-wrap gap-1.5">{confirm.issues.map((x) => <Badge key={x} tone="amber">{x}</Badge>)}</div>
              </div>
            )}
            {confirm.duplicates.length > 0 && (
              <div className="mt-4 text-sm text-slate-600">
                <div className="mb-2 font-medium">같은 날짜로 이미 저장된 S/N</div>
                <div className="flex flex-wrap gap-1.5">{confirm.duplicates.map((x) => <Badge key={x} tone="rose">{x}</Badge>)}</div>
              </div>
            )}
            <div className="mt-6 flex justify-end gap-2">
              <Button onClick={() => { setConfirm(null); jumpNext(); }}>돌아가서 확인</Button>
              <Button variant="primary" onClick={() => save(true)} disabled={saving}>그래도 저장</Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-500">
      <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border-2 border-amber-400 bg-amber-50" /> 확인 필요 (?)</span>
      <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border-2 border-brand-100 bg-brand-50" /> 자동 보정</span>
      <span className="flex items-center gap-1.5"><i className="h-3 w-3 rounded border-2 border-emerald-300 bg-white" /> 직접 수정함</span>
      <span className="flex items-center gap-1.5"><span className="font-semibold">〃</span> 윗줄과 같음</span>
      <span className="text-slate-400">칸을 누르면 이유와 추천값이 보입니다</span>
    </div>
  );
}

/* ====================================================================== 칸 입력 */

function FieldInput({ dk, label, field, value, onChange, list, resolved, mono }: {
  dk: string; label: string; field?: Field; value: string; onChange: (v: string) => void;
  list?: string[]; resolved?: string; mono?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const f = field;
  const q = value.includes("?") || (resolved ?? "").includes("?");
  const edited = f && value !== f.value;
  const tone = q ? "warn" : edited ? "edited" : f?.status === "fixed" ? "fixed" : f?.status === "ditto" ? "ditto" : "ok";
  const ring = {
    warn: "border-amber-400 bg-amber-50/70 focus:ring-amber-400/20 focus:border-amber-500",
    edited: "border-emerald-300 bg-white focus:ring-emerald-400/15 focus:border-emerald-500",
    fixed: "border-brand-100 bg-brand-50/60 focus:ring-brand-500/10 focus:border-brand-500",
    ditto: "border-slate-200 bg-slate-50 text-slate-500 focus:ring-brand-500/10 focus:border-brand-500",
    ok: "border-slate-200 bg-white focus:ring-brand-500/10 focus:border-brand-500",
  }[tone];
  const options = Array.from(new Set([...(f?.suggestion ? [f.suggestion] : []), ...(f?.candidates ?? []), ...(list ?? [])])).filter((x) => x && x !== value);
  const hasInfo = !!(f && (f.note || (f.raw && f.raw !== f.value) || options.length));

  return (
    <div className="relative" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget) && setOpen(false)}>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[11px] font-medium text-slate-500">{label}</span>
        {f?.source === "AI" && <span className="text-[10px] font-semibold text-violet-500">AI</span>}
      </div>
      <div className="relative">
        <input
          data-k={dk}
          className={cx("h-10 w-full rounded-xl border px-3 text-sm text-slate-900 outline-none transition focus:ring-4", ring, mono && "num tracking-tight", hasInfo && "pr-7")}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onFocus={() => setOpen(true)}
          spellCheck={false}
        />
        {hasInfo && <ChevronDown size={14} className="pointer-events-none absolute right-2.5 top-3 text-slate-400" />}
      </div>
      {resolved !== undefined && <div className="mt-1 truncate text-[11px] text-slate-400">= {resolved || "(윗줄 빈칸)"}</div>}
      {open && hasInfo && f && (
        <div className="pop absolute left-0 top-full z-30 mt-1.5 w-72 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-xl" tabIndex={-1}>
          {f.note && <div className="mb-2 leading-relaxed text-slate-700">{f.note}</div>}
          <div className="space-y-0.5 text-slate-400">
            {f.raw && f.raw !== f.value && <div>OCR 원문: <span className="font-mono text-slate-600">{f.raw}</span></div>}
            {f.source && <div>판독: {f.source}</div>}
          </div>
          {options.length > 0 && (
            <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-slate-100 pt-2.5">
              {options.slice(0, 8).map((o) => (
                <button key={o} tabIndex={0}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => { onChange(o); setOpen(false); }}
                  className={cx("rounded-lg px-2 py-1 font-medium transition",
                    o === f.suggestion ? "bg-brand-500 text-white hover:bg-brand-600" : "bg-slate-100 text-slate-700 hover:bg-slate-200")}>
                  {o === f.suggestion && <Sparkles size={11} className="mr-1 inline" />}{o}
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ====================================================================== 기타 (Particle · Check List · Remark) */

function Extra({ draft, values, settings, onChange, hasFrame, id }: {
  draft: Draft; values: Values; settings: Settings | null; onChange: (v: Values) => void; hasFrame: boolean; id: string;
}) {
  const needs = draft.remark.status === "warn" || draft.checklist.some((c) => c.status === "warn");
  const [open, setOpen] = useState(needs);
  useEffect(() => setOpen(needs), [needs]);
  const specs = settings?.checklist ?? [];
  return (
    <Card>
      <button className="flex w-full items-center justify-between px-5 py-3.5" onClick={() => setOpen((o) => !o)}>
        <span className="text-[15px] font-semibold text-slate-900">Liquid Particle · Check List · Remark</span>
        <span className="flex items-center gap-2">
          {draft.remark.value && <Badge>메모 있음</Badge>}
          <ChevronDown size={18} className={cx("text-slate-400 transition", open && "rotate-180")} />
        </span>
      </button>
      {open && (
        <div className="space-y-5 border-t border-slate-100 p-5">
          <div className="grid grid-cols-3 gap-3">
            {[["p02", "0.2μm (EA)"], ["p03", "0.3μm (EA)"], ["p05", "0.5μm (EA)"]].map(([k, l]) => (
              <FieldInput key={k} dk={`h.${k}`} label={`Particle ${l}`} field={draft.header[k]} value={values.header[k] ?? ""} mono
                onChange={(v) => onChange({ ...values, header: { ...values.header, [k]: v } })} />
            ))}
          </div>
          <div className="grid grid-cols-1 gap-x-4 gap-y-3 md:grid-cols-2">
            {draft.checklist.map((f, i) => {
              const s = specs[i];
              return (
                <FieldInput key={i} dk={`c${i}`} field={f} value={values.checklist[i] ?? ""}
                  label={s ? `${s.번호}. ${s.항목}  ·  ${s.기준}` : `점검 ${i + 2}`}
                  onChange={(v) => onChange({ ...values, checklist: values.checklist.map((x, j) => (j === i ? v : x)) })} />
              );
            })}
          </div>
          <div>
            <div className="mb-1 text-[11px] font-medium text-slate-500">Remark</div>
            {hasFrame && <img src={api.cropUrl(id, "remark")} className="mb-2 w-full rounded-xl border border-slate-200" />}
            {draft.remark.note && <div className="mb-2 text-xs text-amber-700">{draft.remark.note}</div>}
            <textarea data-k="remark" rows={3} value={values.remark}
              onChange={(e) => onChange({ ...values, remark: e.target.value })}
              className={cx("w-full rounded-xl border px-3 py-2 text-sm outline-none focus:ring-4 focus:ring-brand-500/10",
                values.remark.includes("?") ? "border-amber-400 bg-amber-50/70" : "border-slate-200")} />
          </div>
        </div>
      )}
    </Card>
  );
}
