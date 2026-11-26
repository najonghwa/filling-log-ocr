import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BarChart3, FileScan, FlaskConical, Settings as Cog } from "lucide-react";
import "./index.css";
import { api, type Settings } from "./api";
import { cx } from "./ui";
import Review from "./pages/Review";
import Dashboard from "./pages/Dashboard";
import SettingsPage from "./pages/Settings";

type PageId = "review" | "dashboard" | "settings";
const NAV: { id: PageId; label: string; icon: typeof FileScan }[] = [
  { id: "review", label: "일지 판독 · 검수", icon: FileScan },
  { id: "dashboard", label: "충전 현황", icon: BarChart3 },
  { id: "settings", label: "설정", icon: Cog },
];

function App() {
  const [page, setPage] = useState<PageId>(() => (location.hash.slice(1) as PageId) || "review");
  const [settings, setSettings] = useState<Settings | null>(null);
  const reload = () => api.settings().then(setSettings).catch(() => setSettings(null));
  useEffect(() => { reload(); }, []);
  useEffect(() => { location.hash = page; }, [page]);
  useEffect(() => {
    const on = () => { const h = location.hash.slice(1) as PageId; if (NAV.some((n) => n.id === h)) setPage(h); };
    addEventListener("hashchange", on);
    return () => removeEventListener("hashchange", on);
  }, []);

  const engine = settings ? settings.engine_labels[settings.engine] : "";
  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r border-slate-200 bg-white">
        <div className="flex items-center gap-2.5 px-5 py-5">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-brand-500 text-white shadow-md shadow-brand-500/30">
            <FlaskConical size={19} />
          </div>
          <div>
            <div className="text-[15px] font-bold tracking-tight text-slate-900">충진일지 OCR</div>
            <div className="text-[11px] text-slate-400">Filling Log Digitizer</div>
          </div>
        </div>
        <nav className="mt-2 space-y-1 px-3">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => setPage(id)}
              className={cx("flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition",
                page === id ? "bg-brand-50 text-brand-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800")}>
              <Icon size={18} strokeWidth={page === id ? 2.2 : 1.8} />
              {label}
            </button>
          ))}
        </nav>
        {settings && (
          <div className="mt-auto space-y-2 border-t border-slate-100 p-4 text-[11px] text-slate-500">
            <Info k="판독 방식" v={engine.split("(")[0]} />
            <Info k="작업자" v={`${settings.workers.filter((w) => w.사용 !== false && w.이름).length}명`} />
            <Info k="등록 캔" v={`${settings.cans.length}개`} />
            <Info k="AI 키" v={settings.has_api_key || settings.env_api_key ? "설정됨" : "없음"} />
          </div>
        )}
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        {/* 검수 화면은 메뉴를 옮겨도 작업 중인 내용이 남도록 숨기기만 함 */}
        <div className={page === "review" ? "" : "hidden"}>
          <Review settings={settings} goSettings={() => setPage("settings")} />
        </div>
        {page === "dashboard" && <Dashboard />}
        {page === "settings" && !settings && <div className="p-8 text-sm text-slate-400">불러오는 중…</div>}
        {page === "settings" && settings && <SettingsPage settings={settings} onSaved={setSettings} />}
      </main>
    </div>
  );
}

function Info({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span className="shrink-0">{k}</span>
      <span className="truncate font-medium text-slate-700">{v}</span>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
