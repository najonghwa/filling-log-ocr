import { useState } from "react";
import { Bot, CheckCircle2, FileSpreadsheet, KeyRound, Loader2, Save, Upload } from "lucide-react";
import { api, type Settings } from "../api";
import { Badge, Button, Card, CardHead, cx, EditableTable, inputCls, Labeled, Tabs, Toast } from "../ui";

type Tab = "workers" | "cans" | "products" | "check" | "rules" | "engine" | "form";

export default function SettingsPage({ settings, onSaved }: { settings: Settings; onSaved: (s: Settings) => void }) {
  const [s, setS] = useState<Settings>(settings);
  const [tab, setTab] = useState<Tab>("workers");
  const [key, setKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [toast, setToast] = useState("");
  const dirty = JSON.stringify(s) !== JSON.stringify(settings) || key !== null;
  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setS((o) => ({ ...o, [k]: v }));

  async function save() {
    setSaving(true);
    try {
      const body: Partial<Settings> = { ...s };
      if (key !== null) body.api_key = key;
      const ns = await api.saveSettings(body);
      setS(ns); setKey(null); onSaved(ns); setToast("설정을 저장했습니다. 다음 판독부터 적용됩니다.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="px-8 pb-12 pt-7">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">설정</h1>
          <p className="mt-1 text-sm text-slate-500">명단·기준을 넣어 두면 OCR 결과를 대조해서 ? 를 정확하게 붙입니다.</p>
        </div>
        <div className="flex items-center gap-3">
          {dirty && <span className="text-xs font-medium text-amber-600">저장하지 않은 변경 있음</span>}
          <Button variant="primary" onClick={save} disabled={!dirty || saving}>
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />} 설정 저장
          </Button>
        </div>
      </div>

      <Tabs value={tab} onChange={setTab} items={[
        { id: "workers", label: `작업자 ${s.workers.length}` }, { id: "cans", label: `캔 S/N ${s.cans.length}` },
        { id: "products", label: "제품" }, { id: "check", label: "점검 기준" }, { id: "rules", label: "판독 기준" },
        { id: "engine", label: "OCR 엔진" }, { id: "form", label: "양식 칸 위치" },
      ]} />

      <div className="mt-5">
        {tab === "workers" && <Workers s={s} set={set} />}
        {tab === "cans" && <Cans s={s} set={set} />}
        {tab === "products" && (
          <Card>
            <CardHead title="제품" sub="ITEM 칸을 이 목록과 맞추고, N.W가 기준충전량 ± 허용오차를 벗어나면 확인 필요로 표시합니다." />
            <div className="p-5">
              <EditableTable rows={s.products} onChange={(v) => set("products", v)}
                blank={{ 제품명: "", 고객사: "", "기준충전량(kg)": null, "허용오차(kg)": 0.3 }}
                cols={[{ key: "제품명", label: "제품명" }, { key: "고객사", label: "고객사" },
                  { key: "기준충전량(kg)", label: "기준충전량 (kg)", type: "number" }, { key: "허용오차(kg)", label: "허용오차 (kg)", type: "number" }]} />
            </div>
          </Card>
        )}
        {tab === "check" && (
          <Card>
            <CardHead title="Check List 기준" sub="결과가 숫자이고 최소/최대를 벗어나면 확인 필요로 표시합니다 (오인식이거나 실제 이상)." />
            <div className="p-5">
              <EditableTable rows={s.checklist} onChange={(v) => set("checklist", v)}
                blank={{ 번호: s.checklist.length + 2, 항목: "", 기준: "", 최소: null, 최대: null }}
                cols={[{ key: "번호", label: "번호", type: "number", width: "70px" }, { key: "항목", label: "항목" },
                  { key: "기준", label: "기준(표시용)", width: "150px" }, { key: "최소", label: "최소", type: "number", width: "100px" },
                  { key: "최대", label: "최대", type: "number", width: "100px" }]} />
            </div>
          </Card>
        )}
        {tab === "rules" && <Rules s={s} set={set} />}
        {tab === "engine" && <Engine s={s} set={set} keyVal={key} setKey={setKey} />}
        {tab === "form" && <FormCheck />}
      </div>
      {toast && <Toast msg={toast} onClose={() => setToast("")} />}
    </div>
  );
}

type P = { s: Settings; set: <K extends keyof Settings>(k: K, v: Settings[K]) => void };

function Workers({ s, set }: P) {
  const [t, setT] = useState("");
  const [res, setRes] = useState<{ name: string; score: number }[] | null>(null);
  return (
    <div className="grid grid-cols-12 gap-5">
      <Card className="col-span-12 lg:col-span-7">
        <CardHead title="작업자 명단" sub="손글씨 이름을 자모(ㄱ·ㅏ…) 단위로 쪼개 이 명단에서 가장 비슷한 사람에게 맞춥니다." />
        <div className="p-5">
          <EditableTable rows={s.workers} onChange={(v) => set("workers", v)} blank={{ 이름: "", 사용: true, 별칭: "" }}
            empty="작업자를 추가하세요"
            cols={[{ key: "이름", label: "이름", width: "30%" }, { key: "사용", label: "사용", type: "bool", width: "70px" },
              { key: "별칭", label: "별칭 (쉼표로 구분 · 성만 쓰거나 서명 습관)", placeholder: "예: 이, 흥길" }]} />
        </div>
      </Card>
      <Card className="col-span-12 lg:col-span-5">
        <CardHead title="이름 맞추기 시험" sub="OCR이 읽은 이름을 넣어 보면 누구로 맞춰지는지 보여줍니다." />
        <div className="p-5">
          <form className="flex gap-2" onSubmit={async (e) => { e.preventDefault(); setRes(await api.nameMatch(t, s.workers)); }}>
            <input className={inputCls} placeholder="예: 이홈진" value={t} onChange={(e) => setT(e.target.value)} />
            <Button type="submit">확인</Button>
          </form>
          {res && (
            <div className="mt-4 space-y-2">
              {res.length === 0 && <div className="text-sm text-slate-400">명단이 비어 있습니다.</div>}
              {res.map((r, i) => (
                <div key={r.name} className="flex items-center gap-3 text-sm">
                  <span className={cx("w-20 truncate", i === 0 ? "font-semibold text-slate-900" : "text-slate-600")}>{r.name}</span>
                  <div className="h-2 flex-1 rounded-full bg-slate-100">
                    <div className={cx("h-2 rounded-full", r.score >= s.name_match_high ? "bg-emerald-500" : r.score >= s.name_match_low ? "bg-amber-400" : "bg-slate-300")}
                      style={{ width: `${r.score * 100}%` }} />
                  </div>
                  <span className="num w-12 text-right text-slate-500">{Math.round(r.score * 100)}%</span>
                </div>
              ))}
              <div className="pt-1 text-[11px] text-slate-400">
                초록: 확정({Math.round(s.name_match_high * 100)}%↑) · 노랑: 후보 + ? ({Math.round(s.name_match_low * 100)}%↑)
              </div>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

function Cans({ s, set }: P) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  async function importFile(f?: File) {
    if (!f) return;
    setBusy(true);
    try {
      const list = await api.importCans(f);
      const have = new Set(s.cans.map((c) => c["S/N"]));
      const add = list.filter((x) => !have.has(x));
      set("cans", [...s.cans, ...add.map((x) => ({ "S/N": x, 메모: "" }))]);
      setMsg(`${list.length}개 읽음 · 새로 ${add.length}개 추가 (저장을 눌러야 반영)`);
    } catch (e) {
      setMsg(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="grid grid-cols-12 gap-5">
      <Card className="col-span-12 lg:col-span-7">
        <CardHead title="캔 S/N 목록" sub="등록된 번호와 대조합니다: 없는 번호 경고, 한 글자 차이 번호 추천. 비워 두면 형식만 검사합니다."
          right={
            <label className="cursor-pointer">
              <input type="file" hidden accept=".xlsx,.csv" onChange={(e) => importFile(e.target.files?.[0])} />
              <span className="inline-flex h-8 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                {busy ? <Loader2 size={14} className="animate-spin" /> : <FileSpreadsheet size={14} />} 엑셀/CSV 가져오기
              </span>
            </label>
          } />
        <div className="p-5">
          {msg && <div className="mb-3 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-700">{msg}</div>}
          <EditableTable rows={s.cans} onChange={(v) => set("cans", v)} blank={{ "S/N": "", 메모: "" }} empty="캔을 추가하거나 엑셀에서 가져오세요 (첫 번째 열)"
            cols={[{ key: "S/N", label: "S/N", width: "40%", placeholder: `${s.sn_prefix}00000` }, { key: "메모", label: "메모" }]} />
        </div>
      </Card>
      <Card className="col-span-12 lg:col-span-5">
        <CardHead title="S/N 형식" />
        <div className="grid grid-cols-2 gap-4 p-5">
          <Labeled label="앞부분"><input className={inputCls} value={s.sn_prefix} onChange={(e) => set("sn_prefix", e.target.value)} /></Labeled>
          <Labeled label="숫자 자릿수"><input type="number" className={inputCls} value={s.sn_digits} onChange={(e) => set("sn_digits", Number(e.target.value))} /></Labeled>
          <div className="col-span-2 rounded-xl bg-slate-50 px-4 py-3 text-sm text-slate-600">
            예: <span className="font-mono font-semibold">{s.sn_prefix}{"1234567890".slice(0, s.sn_digits)}</span>
            <div className="mt-1 text-xs text-slate-400">G0 → GO, O → 0 같은 흔한 오인식은 자동 보정합니다.</div>
          </div>
        </div>
      </Card>
    </div>
  );
}

function Num({ label, hint, value, onChange, step = 0.01 }: { label: string; hint?: string; value: number; onChange: (v: number) => void; step?: number }) {
  return <Labeled label={label} hint={hint}><input type="number" step={step} className={inputCls} value={value} onChange={(e) => onChange(Number(e.target.value))} /></Labeled>;
}

function Rules({ s, set }: P) {
  return (
    <div className="grid grid-cols-12 gap-5">
      <Card className="col-span-12 lg:col-span-6">
        <CardHead title="? 표시 기준" />
        <div className="grid grid-cols-2 gap-4 p-5">
          <Num label="검산 허용 오차 (kg)" hint="|G.W − T.W − N.W| 가 이 값 이하면 일치" value={s.calc_tolerance} onChange={(v) => set("calc_tolerance", v)} />
          <Num label="OCR 신뢰도 기준" hint="이보다 낮으면 ? (검산이 맞으면 해제)" value={s.ocr_score_threshold} onChange={(v) => set("ocr_score_threshold", v)} />
          <Num label="작업자 확정 유사도" hint="이 이상이면 명단의 사람으로 확정" value={s.name_match_high} onChange={(v) => set("name_match_high", v)} step={0.05} />
          <Num label="작업자 후보 유사도" hint="이 이상이면 후보 제시 + ?" value={s.name_match_low} onChange={(v) => set("name_match_low", v)} step={0.05} />
          <Num label="압력 최소 (bar)" value={s.pressure_min} onChange={(v) => set("pressure_min", v)} step={0.1} />
          <Num label="압력 최대 (bar)" value={s.pressure_max} onChange={(v) => set("pressure_max", v)} step={0.1} />
        </div>
      </Card>
      <Card className="col-span-12 lg:col-span-6">
        <CardHead title="저장 위치" />
        <div className="p-5">
          <Labeled label="엑셀 파일 경로" hint="공유 폴더 경로도 가능합니다. 파일이 엑셀에서 열려 있으면 저장되지 않습니다.">
            <input className={inputCls} value={s.excel_path} onChange={(e) => set("excel_path", e.target.value)} />
          </Labeled>
        </div>
      </Card>
    </div>
  );
}

function Engine({ s, set, keyVal, setKey }: P & { keyVal: string | null; setKey: (k: string | null) => void }) {
  const opts: { id: Settings["engine"]; title: string; desc: string; badge?: string }[] = [
    { id: "local", title: "로컬 OCR만", desc: "무료 · 인터넷 불필요 · 숫자/S/N은 잘 읽고 한글 메모는 약함" },
    { id: "hybrid", title: "로컬 + AI 보완", desc: "확인 필요 칸이나 비고가 있을 때만 AI를 한 번 호출", badge: "추천" },
    { id: "ai", title: "AI 전체 판독", desc: "매 장 AI 호출 · 손글씨에 가장 강함 · 인터넷 필요" },
  ];
  const keyOn = s.has_api_key || s.env_api_key;
  return (
    <div className="grid grid-cols-12 gap-5">
      <Card className="col-span-12 lg:col-span-7">
        <CardHead title="판독 방식" sub="어느 방식이든 결과는 똑같이 검산·명단 대조를 거쳐 ? 를 붙입니다." />
        <div className="space-y-2.5 p-5">
          {opts.map((o) => (
            <button key={o.id} onClick={() => set("engine", o.id)}
              className={cx("flex w-full items-start gap-3 rounded-xl border p-4 text-left transition",
                s.engine === o.id ? "border-brand-500 bg-brand-50/50 ring-4 ring-brand-500/10" : "border-slate-200 hover:border-slate-300")}>
              <span className={cx("mt-0.5 grid h-5 w-5 place-items-center rounded-full border-2", s.engine === o.id ? "border-brand-500" : "border-slate-300")}>
                {s.engine === o.id && <span className="h-2.5 w-2.5 rounded-full bg-brand-500" />}
              </span>
              <span>
                <span className="flex items-center gap-2 text-sm font-semibold text-slate-900">{o.title} {o.badge && <Badge tone="blue">{o.badge}</Badge>}</span>
                <span className="mt-0.5 block text-xs text-slate-500">{o.desc}</span>
              </span>
            </button>
          ))}
          {s.engine !== "local" && !keyOn && (
            <div className="rounded-xl bg-amber-50 px-4 py-3 text-xs text-amber-800">API 키가 없으면 '로컬 + AI 보완'은 로컬로만 동작하고, 'AI 전체 판독'은 실패합니다.</div>
          )}
        </div>
      </Card>
      <Card className="col-span-12 lg:col-span-5">
        <CardHead title={<span className="flex items-center gap-2"><Bot size={17} /> AI (Claude) 연결</span>} />
        <div className="space-y-4 p-5">
          <div className="flex items-center gap-2 text-sm">
            {keyOn ? <Badge tone="green"><CheckCircle2 size={11} /> {s.has_api_key ? "API 키 저장됨" : "환경변수 키 사용"}</Badge> : <Badge>키 없음</Badge>}
          </div>
          <Labeled label={<span className="flex items-center gap-1"><KeyRound size={12} /> Anthropic API 키</span>}
            hint="이 PC의 data/settings.json 에 저장됩니다. 공용 PC라면 환경변수 ANTHROPIC_API_KEY 사용을 권장합니다.">
            <input type="password" className={inputCls} placeholder={s.has_api_key ? "•••••••• (바꾸려면 새 키 입력)" : "sk-ant-..."}
              value={keyVal ?? ""} onChange={(e) => setKey(e.target.value)} />
          </Labeled>
          {s.has_api_key && <button className="text-xs text-rose-600 hover:underline" onClick={() => setKey("")}>저장된 키 삭제</button>}
          <Labeled label="모델"><input className={inputCls} value={s.model} onChange={(e) => set("model", e.target.value)} /></Labeled>
        </div>
      </Card>
    </div>
  );
}

function FormCheck() {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <Card>
      <CardHead title="양식 칸 위치 확인" sub="양식이 바뀌었거나 칸이 어긋나 보이면 일지 한 장을 올려 확인하세요. 좌표는 core/form.py 맨 위에 있습니다."
        right={
          <label className="cursor-pointer">
            <input type="file" hidden accept=".pdf,.png,.jpg,.jpeg" onChange={async (e) => {
              const f = e.target.files?.[0]; if (!f) return;
              setBusy(true); setErr("");
              try { setUrl(await api.templateCheck(f)); } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
            }} />
            <span className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-brand-500 px-3.5 text-sm font-medium text-white hover:bg-brand-600">
              {busy ? <Loader2 size={15} className="animate-spin" /> : <Upload size={15} />} 일지 올리기
            </span>
          </label>
        } />
      <div className="p-5">
        {err && <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{err}</div>}
        {url ? <img src={url} className="mx-auto max-w-3xl rounded-xl border border-slate-200" />
          : <div className="py-16 text-center text-sm text-slate-400">주황 칸: 충전 표 · 파랑 칸: 그 밖의 칸</div>}
      </div>
    </Card>
  );
}
