"""엑셀 누적 저장: '충전내역'(캔 1개 = 1줄), '일지'(일지 1장 = 1줄) 두 시트."""
from __future__ import annotations

from datetime import datetime
from pathlib import Path

import pandas as pd
from openpyxl import Workbook, load_workbook
from openpyxl.styles import Alignment, Font, PatternFill

CAN_COLS = ["일지ID", "날짜", "제품명", "고객사", "기준충전량(kg)", "구분", "캔 S/N",
            "T.W(kg)", "G.W(kg)", "N.W(kg)", "검산차이(kg)", "조립후압력", "충전전압력", "작업자",
            "Batch No", "Lot No", "원본파일", "저장시각"]


def log_cols(checklist_names: list[str]) -> list[str]:
    return (["일지ID", "날짜", "제품명", "Filling Weight", "고객사", "Batch No", "Lot No",
             "총충전량(kg)", "캔수", "Particle 0.2μm", "Particle 0.3μm", "Particle 0.5μm"]
            + [f"점검 {n}" for n in checklist_names]
            + ["Remark", "판독방식", "원본파일", "저장시각"])


def _ensure(path: Path, checklist_names: list[str]):
    if path.exists():
        return load_workbook(path)
    wb = Workbook()
    ws = wb.active
    ws.title = "충전내역"
    for title, cols in (("충전내역", CAN_COLS), ("일지", log_cols(checklist_names))):
        ws = wb[title] if title in wb.sheetnames else wb.create_sheet(title)
        ws.append(cols)
        for c in ws[1]:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="305496")
            c.alignment = Alignment(horizontal="center")
        ws.freeze_panes = "A2"
        for i, col in enumerate(cols, 1):
            ws.column_dimensions[ws.cell(1, i).column_letter].width = max(10, min(28, len(col) * 2))
    return wb


def existing_keys(path: Path) -> set[tuple[str, str]]:
    """이미 저장된 (날짜, 캔 S/N) — 중복 저장 경고용"""
    if not path.exists():
        return set()
    try:
        df = pd.read_excel(path, sheet_name="충전내역", dtype=str)
    except (ValueError, OSError):
        return set()
    return set(zip(df["날짜"].fillna(""), df["캔 S/N"].fillna("")))


def append(path: Path, log_row: dict, can_rows: list[dict], checklist_names: list[str]) -> None:
    """PermissionError: 엑셀 파일이 열려 있을 때"""
    path.parent.mkdir(parents=True, exist_ok=True)
    wb = _ensure(path, checklist_names)
    now = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    ws = wb["충전내역"]
    cols = [c.value for c in ws[1]]
    for r in can_rows:
        r = {**r, "저장시각": now}
        ws.append([r.get(c, "") for c in cols])
    ws = wb["일지"]
    cols = [c.value for c in ws[1]]
    lr = {**log_row, "저장시각": now}
    ws.append([lr.get(c, "") for c in cols])
    wb.save(path)


def load(path: Path) -> tuple[pd.DataFrame, pd.DataFrame]:
    if not path.exists():
        return pd.DataFrame(columns=CAN_COLS), pd.DataFrame()
    cans = pd.read_excel(path, sheet_name="충전내역")
    logs = pd.read_excel(path, sheet_name="일지")
    return cans, logs
