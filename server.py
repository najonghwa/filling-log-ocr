"""충진일지 OCR 서버 — 실행: run.bat  (또는 python server.py)

React 화면(frontend/dist)과 판독·저장 API(/api/*)를 한 프로세스에서 제공한다.
"""
from __future__ import annotations

import io
import threading
import uuid
import webbrowser
from pathlib import Path

import cv2
import numpy as np
import pandas as pd
from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageOps
from pydantic import BaseModel

from core import config, excel_store, form, pipeline, service
from core.validate import count_issues, jamo_similarity

APP_DIR = Path(__file__).resolve().parent
DIST = APP_DIR / "frontend" / "dist"
app = FastAPI(title="충진일지 OCR")
PAGES: dict[str, dict] = {}   # 업로드된 일지 (메모리)
LOCK = threading.Lock()       # OCR 엔진은 한 번에 하나씩


# ---------------------------------------------------------------- 이미지 유틸

def to_png(img: np.ndarray, max_side: int | None = None) -> bytes:
    if max_side:
        s = max_side / max(img.shape[:2])
        if s < 1:
            img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".png", img)
    return buf.tobytes()


def pil_to_bgr(im: Image.Image) -> np.ndarray:
    return cv2.cvtColor(np.array(ImageOps.exif_transpose(im).convert("RGB")), cv2.COLOR_RGB2BGR)


def split_upload(name: str, data: bytes) -> list[tuple[str, np.ndarray]]:
    """이미지 → [1장], PDF → [페이지마다 1장]"""
    if name.lower().endswith(".pdf") or data[:4] == b"%PDF":
        import pypdfium2 as pdfium
        pdf = pdfium.PdfDocument(data)
        out = []
        for i in range(len(pdf)):
            pil = pdf[i].render(scale=200 / 72).to_pil()  # 200dpi
            out.append((f"{name} p{i + 1}" if len(pdf) > 1 else name, pil_to_bgr(pil)))
        return out
    return [(name, pil_to_bgr(Image.open(io.BytesIO(data))))]


# ---------------------------------------------------------------- 일지 업로드 / 판독

@app.post("/api/upload")
async def upload(files: list[UploadFile] = File(...)):
    out = []
    for f in files:
        data = await f.read()
        try:
            pages = split_upload(f.filename or "upload", data)
        except Exception as e:  # 깨진 파일
            raise HTTPException(400, f"'{f.filename}'을(를) 열지 못했습니다: {e}")
        for name, img in pages:
            pid = uuid.uuid4().hex[:12]
            PAGES[pid] = {"name": name, "img": img, "png": to_png(img), "result": None, "saved": None}
            out.append({"id": pid, "name": name, "width": img.shape[1], "height": img.shape[0]})
    return out


@app.get("/api/pages/{pid}/image")
def page_image(pid: str):
    p = _page(pid)
    return Response(p["png"], media_type="image/png")


@app.get("/api/pages/{pid}/crop/{key}")
def page_crop(pid: str, key: str):
    p = _page(pid)
    w = (p.get("result") or {}).get("warped")
    if w is None or key not in form.CELLS:
        raise HTTPException(404)
    return Response(to_png(form.crop(w, key, px=0)), media_type="image/png")


@app.post("/api/pages/{pid}/ocr")
def page_ocr(pid: str):
    p = _page(pid)
    s = config.load_settings()
    with LOCK:
        try:
            res = pipeline.run(p["img"], s)
        except (ValueError, RuntimeError) as e:
            raise HTTPException(422, str(e))
    p["result"] = res
    p["saved"] = None
    d = res["draft"]
    return {"draft": d, "messages": res["messages"], "issues": count_issues(d),
            "has_frame": res["warped"] is not None}


class SaveBody(BaseModel):
    values: dict
    force: bool = False


@app.post("/api/pages/{pid}/check")
def page_check(pid: str, body: SaveBody):
    v = service.normalize(body.values)
    return {"issues": service.open_issues(v), "duplicates": service.duplicates(v, config.load_settings())}


@app.post("/api/pages/{pid}/save")
def page_save(pid: str, body: SaveBody):
    p = _page(pid)
    if not p.get("result"):
        raise HTTPException(400, "먼저 판독하세요.")
    s = config.load_settings()
    v = service.normalize(body.values)
    issues, dups = service.open_issues(v), service.duplicates(v, s)
    if (issues or dups) and not body.force:
        return JSONResponse({"saved": False, "issues": issues, "duplicates": dups}, status_code=409)
    d = p["result"]["draft"]
    try:
        log_id = service.save(v, p["png"], Path(p["name"]).stem + ".png", d.get("engine", ""), d.get("target"), s)
    except PermissionError:
        raise HTTPException(423, f"'{Path(s['excel_path']).name}' 파일이 엑셀에서 열려 있습니다. 닫고 다시 저장하세요.")
    p["saved"] = log_id
    return {"saved": True, "log_id": log_id}


@app.delete("/api/pages/{pid}")
def page_delete(pid: str):
    PAGES.pop(pid, None)
    return {"ok": True}


def _page(pid: str) -> dict:
    if pid not in PAGES:
        raise HTTPException(404, "일지를 찾을 수 없습니다 (서버가 다시 시작됐다면 다시 올려 주세요).")
    return PAGES[pid]


# ---------------------------------------------------------------- 기록 / 대시보드

def _records(df: pd.DataFrame) -> list[dict]:
    df = df.astype(object).where(pd.notna(df), None)
    return df.to_dict("records")


@app.get("/api/records")
def records():
    s = config.load_settings()
    path = Path(s["excel_path"])
    try:
        cans, logs = excel_store.load(path)
    except PermissionError:
        raise HTTPException(423, "엑셀 파일이 열려 있어 읽지 못했습니다.")
    if not cans.empty:
        cans["날짜"] = cans["날짜"].astype(str).str[:10]
    if not logs.empty:
        logs["날짜"] = logs["날짜"].astype(str).str[:10]
    return {"cans": _records(cans), "logs": _records(logs), "file": path.name}


@app.get("/api/export")
def export():
    path = Path(config.load_settings()["excel_path"])
    if not path.exists():
        raise HTTPException(404, "아직 저장된 기록이 없습니다.")
    return FileResponse(path, filename=path.name)


# ---------------------------------------------------------------- 설정

@app.get("/api/settings")
def get_settings():
    s = config.load_settings()
    key = s.pop("api_key", "")
    import os
    s["has_api_key"] = bool(key)
    s["env_api_key"] = bool(os.environ.get("ANTHROPIC_API_KEY"))
    s["engine_labels"] = config.ENGINE_LABELS
    return s


@app.put("/api/settings")
def put_settings(body: dict):
    s = config.load_settings()
    new_key = body.pop("api_key", None)   # None: 그대로, "": 삭제, 값: 변경
    for k in ("has_api_key", "env_api_key", "engine_labels"):
        body.pop(k, None)
    s.update({k: v for k, v in body.items() if k in config.DEFAULTS})
    if new_key is not None:
        s["api_key"] = new_key
    config.save_settings(s)
    return get_settings()


class NameBody(BaseModel):
    text: str
    workers: list[dict] | None = None


@app.post("/api/name-match")
def name_match(body: NameBody):
    s = config.load_settings()
    roster = config.active_workers({"workers": body.workers if body.workers is not None else s["workers"]})
    sc = sorted(((jamo_similarity(body.text, w["name"]), w["name"]) for w in roster), reverse=True)
    return [{"name": n, "score": round(v, 3)} for v, n in sc[:5]]


@app.post("/api/template-check")
async def template_check(file: UploadFile = File(...)):
    pages = split_upload(file.filename or "", await file.read())
    w, _ = form.prepare(pages[0][1])
    if w is None:
        raise HTTPException(422, "양식 테두리를 찾지 못했습니다.")
    return Response(to_png(form.overlay(w), 1400), media_type="image/png")


@app.post("/api/import-cans")
async def import_cans(file: UploadFile = File(...)):
    data = await file.read()
    df = pd.read_csv(io.BytesIO(data), dtype=str) if (file.filename or "").endswith(".csv") \
        else pd.read_excel(io.BytesIO(data), dtype=str)
    return [str(x).strip().upper() for x in df.iloc[:, 0].dropna() if str(x).strip()]


# ---------------------------------------------------------------- 화면

if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = DIST / path
        return FileResponse(f if path and f.is_file() else DIST / "index.html")


if __name__ == "__main__":
    import argparse

    import uvicorn

    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8600)
    ap.add_argument("--host", default="127.0.0.1", help="다른 PC에서도 접속하려면 0.0.0.0")
    ap.add_argument("--no-browser", action="store_true")
    a = ap.parse_args()
    if not a.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(f"http://localhost:{a.port}")).start()
    uvicorn.run(app, host=a.host, port=a.port, log_level="warning")
