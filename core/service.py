"""검수 화면에서 받은 값 → 확인 필요 목록 / 엑셀 저장. (화면 종류와 무관한 로직)"""
from __future__ import annotations

from datetime import datetime
from pathlib import Path

from . import config, excel_store
from .validate import DITTO, ROW_KEYS, num_of, resolve_ditto

ROW_LABELS = {"sn": "S/N", "tw": "T.W", "gw": "G.W", "nw": "N.W",
              "p_after": "조립 후 압력", "p_before": "충전 전 압력", "worker": "작업자"}
HEADER_LABELS = {"date": "날짜", "item": "제품명", "filling_weight": "Filling Weight",
                 "customer": "고객사", "batch": "Batch No", "lot": "Lot No", "total": "총 충전량",
                 "p02": "Particle 0.2μm", "p03": "Particle 0.3μm", "p05": "Particle 0.5μm"}


def normalize(values: dict) -> dict:
    """화면 값 정리 + 〃 를 윗줄 값으로 치환"""
    s = lambda x: str(x if x is not None else "").strip()
    header = {k: s(v) for k, v in values.get("header", {}).items()}
    rows = [({k: s(r.get(k)) for k in ROW_KEYS} if r else None) for r in values.get("rows", [])]
    for k in ("p_after", "p_before", "worker"):
        resolve_ditto(rows, k)
    return {"header": header, "rows": rows,
            "checklist": [s(c) for c in values.get("checklist", [])], "remark": s(values.get("remark"))}


def open_issues(v: dict) -> list[str]:
    q = [HEADER_LABELS.get(k, k) for k, x in v["header"].items() if "?" in x]
    for i, r in enumerate(v["rows"]):
        if r:
            q += [f"{i + 1}번 {ROW_LABELS[k]}" for k in ROW_KEYS if "?" in r[k] or r[k] == DITTO]
    q += [f"점검 {i + 2}" for i, x in enumerate(v["checklist"]) if "?" in x]
    if "?" in v["remark"]:
        q.append("Remark")
    return q


def duplicates(v: dict, settings: dict) -> list[str]:
    keys = excel_store.existing_keys(Path(settings["excel_path"]))
    return [r["sn"] for r in v["rows"] if r and (v["header"].get("date", ""), r["sn"]) in keys]


def save(v: dict, image_bytes: bytes, image_name: str, engine: str, target, settings: dict) -> str:
    """엑셀에 추가하고 일지ID 반환. PermissionError: 엑셀 파일이 열려 있음"""
    h = v["header"]
    log_id = f"{h.get('date', '')}_{h.get('item', '')}_{datetime.now().strftime('%H%M%S')}"
    config.IMAGE_DIR.mkdir(parents=True, exist_ok=True)
    img_path = config.IMAGE_DIR / f"{log_id}{Path(image_name).suffix or '.png'}"
    img_path.write_bytes(image_bytes)

    can_rows = []
    for i, r in enumerate(v["rows"]):
        if not r:
            continue
        tw, gw, nw = num_of(r["tw"]), num_of(r["gw"]), num_of(r["nw"])
        can_rows.append({
            "일지ID": log_id, "날짜": h.get("date"), "제품명": h.get("item"), "고객사": h.get("customer"),
            "기준충전량(kg)": target, "구분": i + 1, "캔 S/N": r["sn"],
            "T.W(kg)": tw, "G.W(kg)": gw, "N.W(kg)": nw,
            "검산차이(kg)": round(gw - tw - nw, 3) if None not in (tw, gw, nw) else None,
            "조립후압력": r["p_after"], "충전전압력": r["p_before"], "작업자": r["worker"],
            "Batch No": h.get("batch"), "Lot No": h.get("lot"), "원본파일": img_path.name,
        })
    names = [f"{c.get('번호')}. {c.get('항목')}" for c in settings.get("checklist", [])]
    log_row = {
        "일지ID": log_id, "날짜": h.get("date"), "제품명": h.get("item"), "Filling Weight": h.get("filling_weight"),
        "고객사": h.get("customer"), "Batch No": h.get("batch"), "Lot No": h.get("lot"),
        "총충전량(kg)": num_of(h.get("total", "")), "캔수": len(can_rows),
        "Particle 0.2μm": h.get("p02"), "Particle 0.3μm": h.get("p03"), "Particle 0.5μm": h.get("p05"),
        **{f"점검 {n}": x for n, x in zip(names, v["checklist"])},
        "Remark": v["remark"], "판독방식": engine, "원본파일": img_path.name,
    }
    excel_store.append(Path(settings["excel_path"]), log_row, can_rows, names)
    return log_id
