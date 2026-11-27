import { useEffect, useMemo, useState } from "react";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Download, Inbox, RefreshCw, Search } from "lucide-react";
import { api, type Rec } from "../api";
import { Badge, Button, Card, CardHead, cx, inputCls, Tabs } from "../ui";

const SERIES = "#2a78d6"; // 단일 계열: 범례 없이 제목으로 표시
const AXIS = { fontSize: 11, fill: "#64748b" };
const n = (v: unknown) => (typeof v === "number" ? v : v == null || v === "" ? 0 : Number(v) || 0);
const fmt = (v: number, d = 2) => v.toLocaleString("ko-KR", { minimumFractionDigits: d, maximumFractionDigits: d });

type Range = "7" | "30" | "90" | "all";

export default function Dashboard() {
  const [data, setData] = useState<{ cans: Rec[]; logs: Rec[]; file: string } | null>(null);
  const [err, setErr] = useState("");
  const [range, setRange] = useState<Range>("30");
  const [prod, setProd] = useState("");
  const [worker, setWorker] = useState("");
  const [tab, setTab] = useState<"can" | "rec">("can");
  const [q, setQ] = useState("");

  const load = () => api.records().then((d) => { setData(d); setErr(""); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); }, []);

  const all = data?.cans ?? [];
  const maxDate = all.reduce((m, r) => (String(r["날짜"]) > m ? String(r["날짜"]) : m), "");
  const rows = useMemo(() => {
    let from = "";
    if (range !== "all" && maxDate) {
      const d = new Date(maxDate);
      d.setDate(d.getDate() - Number(range) + 1);
      from = d.toISOString().slice(0, 10);
    }
    return all.filter((r) => String(r["날짜"]) >= from && (!prod || r["제품명"] === prod) && (!worker || r["작업자"] === worker));
  }, [all, range, prod, worker, maxDate]);

  const products = [...new Set(all.map((r) => String(r["제품명"] ?? "")).filter(Boolean))];
  const workers = [...new Set(all.map((r) => String(r["작업자"] ?? "")).filter(Boolean))];

  const total = rows.reduce((a, r) => a + n(r["N.W(kg)"]), 0);
  const logs = new Set(rows.map((r) => r["일지ID"])).size;
  const avg = rows.length ? total / rows.length : 0;
  const devs = rows.filter((r) => r["기준충전량(kg)"] != null).map((r) => n(r["N.W(kg)"]) - n(r["기준충전량(kg)"]));
  const avgDev = devs.length ? devs.reduce((a, b) => a + b, 0) / devs.length : null;

  const daily = useMemo(() => {
    const m = new Map<string, { kg: number; cans: number }>();
    rows.forEach((r) => {
      const k = String(r["날짜"]);
      const o = m.get(k) ?? { kg: 0, cans: 0 };
      o.kg += n(r["N.W(kg)"]); o.cans += 1; m.set(k, o);
    });
    return [...m.entries()].sort().map(([d, o]) => ({ d: d.slice(5), date: d, kg: +o.kg.toFixed(2), cans: o.cans }));
  }, [rows]);

  const group = (key: string) => {
    const m = new Map<string, { kg: number; cans: number }>();
    rows.forEach((r) => {
      const k = String(r[key] ?? "-");
      const o = m.get(k) ?? { kg: 0, cans: 0 };
      o.kg += n(r["N.W(kg)"]); o.cans += 1; m.set(k, o);
    });
    return [...m.entries()].map(([name, o]) => ({ name, kg: +o.kg.toFixed(2), cans: o.cans })).sort((a, b) => b.kg - a.kg);
  };
  const byWorker = useMemo(() => group("작업자"), [rows]);
  const byProduct = useMemo(() => group("제품명"), [rows]);

  const byCan = useMemo(() => {
    const m = new Map<string, { cnt: number; kg: number; tw: number[]; last: string }>();
    rows.forEach((r) => {
      const k = String(r["캔 S/N"] ?? "-");
      const o = m.get(k) ?? { cnt: 0, kg: 0, tw: [], last: "" };
      o.cnt += 1; o.kg += n(r["N.W(kg)"]); o.tw.push(n(r["T.W(kg)"]));
      if (String(r["날짜"]) > o.last) o.last = String(r["날짜"]);
      m.set(k, o);
    });
    return [...m.entries()].map(([sn, o]) => {
      const twAvg = o.tw.reduce((a, b) => a + b, 0) / o.tw.length;
      const twSpread = Math.max(...o.tw) - Math.min(...o.tw);
      return { sn, ...o, twAvg, twSpread };
    }).sort((a, b) => b.last.localeCompare(a.last));
  }, [rows]);

  if (err) return <Shell><Card className="p-8 text-rose-600">{err}</Card></Shell>;
  if (!data) return <Shell><div className="p-8 text-slate-400">불러오는 중…</div></Shell>;
  if (!all.length) {
    return (
      <Shell>
        <Card className="flex flex-col items-center py-20 text-center">
          <div className="grid h-14 w-14 place-items-center rounded-2xl bg-slate-100 text-slate-400"><Inbox size={28} /></div>
          <div className="mt-4 text-lg font-semibold text-slate-800">아직 저장된 기록이 없습니다</div>
          <div className="mt-1 text-sm text-slate-500">일지를 판독하고 <b>엑셀에 저장</b>하면 여기에 쌓입니다.</div>
        </Card>
      </Shell>
    );
  }

  const ql = q.trim().toLowerCase();
  const recs = rows.filter((r) => !ql || Object.values(r).some((v) => String(v ?? "").toLowerCase().includes(ql)))
    .sort((a, b) => String(b["날짜"]).localeCompare(String(a["날짜"])));

  return (
    <Shell
      right={
        <div className="flex gap-2">
          <Button onClick={load}><RefreshCw size={15} /> 새로고침</Button>
          <a href="/api/export"><Button variant="primary"><Download size={15} /> {data.file}</Button></a>
        </div>
      }
    >
      {/* 필터: 차트 위 한 줄 */}
      <div className="mb-5 flex flex-wrap items-center gap-3">
        <Tabs value={range} onChange={setRange} items={[
          { id: "7", label: "최근 7일" }, { id: "30", label: "30일" }, { id: "90", label: "90일" }, { id: "all", label: "전체" },
        ]} />
        <select className={cx(inputCls.replace("w-full", ""), "w-40")} value={prod} onChange={(e) => setProd(e.target.value)}>
          <option value="">전체 제품</option>
          {products.map((p) => <option key={p}>{p}</option>)}
        </select>
        <select className={cx(inputCls.replace("w-full", ""), "w-40")} value={worker} onChange={(e) => setWorker(e.target.value)}>
          <option value="">전체 작업자</option>
          {workers.map((p) => <option key={p}>{p}</option>)}
        </select>
        <span className="text-xs text-slate-400">기준일 {maxDate}</span>
      </div>

      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Kpi label="총 충전량" value={fmt(total)} unit="kg" />
        <Kpi label="충전 캔 수" value={rows.length.toLocaleString()} unit="캔" sub={`일지 ${logs}장`} />
        <Kpi label="캔당 평균 N.W" value={fmt(avg)} unit="kg" />
        <Kpi label="기준 대비 평균 편차" value={avgDev === null ? "-" : `${avgDev >= 0 ? "+" : ""}${fmt(avgDev, 3)}`} unit={avgDev === null ? "" : "kg"}
          sub={avgDev === null ? "제품 기준충전량 미설정" : "N.W − 기준충전량"} />
      </div>

      <div className="mt-5 grid grid-cols-12 gap-5">
        <Card className="col-span-12 xl:col-span-8">
          <CardHead title="일별 충전량 (kg)" sub="막대에 마우스를 올리면 캔 수가 보입니다" />
          <div className="h-72 px-3 pb-3 pt-4">
            <ResponsiveContainer>
              <BarChart data={daily} margin={{ left: 0, right: 8, top: 4 }}>
                <CartesianGrid vertical={false} stroke="#eef2f6" />
                <XAxis dataKey="d" tick={AXIS} tickLine={false} axisLine={{ stroke: "#e2e8f0" }} />
                <YAxis tick={AXIS} tickLine={false} axisLine={false} width={44} />
                <Tooltip cursor={{ fill: "#f1f5f9" }} content={<Tip unit="kg" extra={(p: { cans: number }) => `${p.cans}캔`} labelKey="date" />} />
                <Bar isAnimationActive={false} dataKey="kg" fill={SERIES} radius={[4, 4, 0, 0]} maxBarSize={36} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
        <Card className="col-span-12 xl:col-span-4">
          <CardHead title={products.length > 1 && !prod ? "제품별 충전량 (kg)" : "작업자별 충전량 (kg)"} />
          <div className="h-72 px-3 pb-3 pt-4">
            <ResponsiveContainer>
              <BarChart data={products.length > 1 && !prod ? byProduct : byWorker} layout="vertical" margin={{ left: 8, right: 16 }}>
                <CartesianGrid horizontal={false} stroke="#eef2f6" />
                <XAxis type="number" tick={AXIS} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" tick={{ ...AXIS, fill: "#334155" }} tickLine={false} axisLine={false} width={64} />
                <Tooltip cursor={{ fill: "#f1f5f9" }} content={<Tip unit="kg" extra={(p: { cans: number }) => `${p.cans}캔`} labelKey="name" />} />
                <Bar isAnimationActive={false} dataKey="kg" fill={SERIES} radius={[0, 4, 4, 0]} maxBarSize={26} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      </div>

      <Card className="mt-5">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <Tabs value={tab} onChange={setTab} items={[{ id: "can", label: `캔 S/N별 (${byCan.length})` }, { id: "rec", label: `전체 기록 (${rows.length})` }]} />
          {tab === "rec" && (
            <div className="relative w-64">
              <Search size={15} className="absolute left-3 top-3 text-slate-400" />
              <input className={cx(inputCls, "pl-9")} placeholder="S/N, 작업자, 날짜 검색" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
          )}
        </div>
        <div className="max-h-[480px] overflow-auto">
          {tab === "can" ? (
            <Table head={["캔 S/N", "충전 횟수", "총 충전량 (kg)", "평균 T.W (kg)", "T.W 변동폭", "최근 충전일"]}
              rows={byCan.map((c) => [
                <span className="font-medium text-slate-900">{c.sn}</span>, c.cnt, fmt(c.kg), fmt(c.twAvg),
                c.twSpread > 0.1 ? <Badge tone="amber">{fmt(c.twSpread)}</Badge> : fmt(c.twSpread), c.last,
              ])} align={[0, 1, 1, 1, 1, 0]} />
          ) : (
            <Table head={["날짜", "제품", "캔 S/N", "T.W", "G.W", "N.W", "검산", "압력(조립/충전)", "작업자"]}
              rows={recs.map((r) => [
                r["날짜"], r["제품명"], <span className="font-medium text-slate-900">{String(r["캔 S/N"] ?? "")}</span>,
                fmt(n(r["T.W(kg)"])), fmt(n(r["G.W(kg)"])), fmt(n(r["N.W(kg)"])),
                Math.abs(n(r["검산차이(kg)"])) <= 0.02 ? <Badge tone="green">일치</Badge> : <Badge tone="rose">{fmt(n(r["검산차이(kg)"]))}</Badge>,
                `${r["조립후압력"] ?? ""} / ${r["충전전압력"] ?? ""}`, r["작업자"],
              ])} align={[0, 0, 0, 1, 1, 1, 0, 0, 0]} />
          )}
        </div>
      </Card>
    </Shell>
  );
}

function Shell({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="px-8 pb-12 pt-7">
      <div className="mb-6 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">충전 현황</h1>
          <p className="mt-1 text-sm text-slate-500">검수 후 저장한 충진일지 기준</p>
        </div>
        {right}
      </div>
      {children}
    </div>
  );
}

function Kpi({ label, value, unit, sub }: { label: string; value: string; unit: string; sub?: string }) {
  return (
    <Card className="px-5 py-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-2 flex items-baseline gap-1">
        <span className="num text-[28px] font-bold leading-none tracking-tight text-slate-900">{value}</span>
        <span className="text-sm text-slate-500">{unit}</span>
      </div>
      {sub && <div className="mt-1.5 text-[11px] text-slate-400">{sub}</div>}
    </Card>
  );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function Tip({ active, payload, unit, extra, labelKey }: any) {
  if (!active || !payload?.length) return null;
  const p = payload[0].payload;
  return (
    <div className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs shadow-lg">
      <div className="mb-1 text-slate-500">{p[labelKey]}</div>
      <div className="flex items-center gap-2">
        <i className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES }} />
        <span className="num font-semibold text-slate-900">{fmt(p.kg)} {unit}</span>
        {extra && <span className="text-slate-500">· {extra(p)}</span>}
      </div>
    </div>
  );
}

function Table({ head, rows, align }: { head: string[]; rows: React.ReactNode[][]; align: number[] }) {
  return (
    <table className="w-full text-sm">
      <thead className="sticky top-0 bg-slate-50 text-xs text-slate-500">
        <tr>{head.map((h, i) => <th key={h} className={cx("px-5 py-2.5 font-medium", align[i] ? "text-right" : "text-left")}>{h}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((r, i) => (
          <tr key={i} className="hover:bg-slate-50/70">
            {r.map((c, j) => <td key={j} className={cx("num px-5 py-2.5 text-slate-600", align[j] ? "text-right" : "text-left")}>{c as React.ReactNode}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
