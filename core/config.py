"""설정(작업자·제품·캔 S/N·검사 기준·OCR 방식) 저장/불러오기."""
from __future__ import annotations

import copy
import json
import os
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent.parent
# 기본은 프로그램 폴더의 data/. 환경변수 FILLING_DATA_DIR 로 바꿀 수 있음 (데모·테스트용)
DATA_DIR = Path(os.environ.get("FILLING_DATA_DIR") or APP_DIR / "data")
IMAGE_DIR = DATA_DIR / "images"
SETTINGS_PATH = DATA_DIR / "settings.json"

# 양식에 인쇄된 Check List 항목 (번호 2~11). min/max 가 있으면 범위 검사.
DEFAULT_CHECKLIST = [
    {"번호": 2, "항목": "Pump PCW 유량 확인(Flowmeter)", "기준": "6~7L/min", "최소": 6.0, "최대": 7.0},
    {"번호": 3, "항목": "N2 압력 확인(PT-2201)", "기준": "4~5bar", "최소": 4.0, "최대": 5.0},
    {"번호": 4, "항목": "Vent단 압력 확인(PT-2214)", "기준": "0.0bar 이하", "최소": None, "최대": 0.0},
    {"번호": 5, "항목": "Vacuum단 압력 확인(PT-2213)", "기준": "-0.998bar 이하", "최소": None, "최대": -0.998},
    {"번호": 6, "항목": "Filter 차압 확인(PT-2205/PT-2206)", "기준": "1.5bar 이하", "최소": None, "최대": 1.5},
    {"번호": 7, "항목": "Pump Trap LN2 확인", "기준": "25% 이상", "최소": 25.0, "최대": None},
    {"번호": 8, "항목": "Main PT 압력", "기준": "1.5~2.5bar", "최소": 1.5, "최대": 2.5},
    {"번호": 9, "항목": "Loadcell과 PLC 수치 일치 여부 확인", "기준": "-", "최소": None, "최대": None},
    {"번호": 10, "항목": "HYT Room N2 Moisture", "기준": "2ppb 이하", "최소": None, "최대": 2.0},
    {"번호": 11, "항목": "작업시간", "기준": "-", "최소": None, "최대": None},
]

DEFAULTS: dict = {
    # 명단
    "workers": [],  # [{"이름": "홍길동", "사용": True, "별칭": "홍,길동"}]
    "products": [
        {"제품명": "TMDSO", "고객사": "SKHY", "기준충전량(kg)": 13.49, "허용오차(kg)": 0.3},
    ],
    "cans": [],  # [{"S/N": "GO-30732", "메모": ""}]
    "checklist": DEFAULT_CHECKLIST,
    # 형식·기준
    "sn_prefix": "GO-",
    "sn_digits": 5,
    "calc_tolerance": 0.02,      # |G.W - T.W - N.W| 허용 오차 (kg)
    "pressure_min": 0.0,
    "pressure_max": 10.0,
    "ocr_score_threshold": 0.80,  # 이 값보다 낮으면 '?' 표시 (검산 통과 시 제외)
    "name_match_high": 0.80,      # 이 이상이면 해당 작업자로 확정
    "name_match_low": 0.50,       # 이 이상이면 후보로 제시 + '?'
    # OCR 엔진
    "engine": "hybrid",           # local | hybrid | ai
    "api_key": "",
    "model": "claude-opus-5-5",
    # 저장
    "excel_path": str(DATA_DIR / "충진기록.xlsx"),
}

ENGINE_LABELS = {
    "local": "로컬 OCR만 (무료, 오프라인)",
    "hybrid": "로컬 OCR + 확인 필요한 칸·비고만 AI 재판독 (추천)",
    "ai": "AI(Claude)로 전체 판독",
}


def load_settings() -> dict:
    s = copy.deepcopy(DEFAULTS)
    if SETTINGS_PATH.exists():
        try:
            s.update(json.loads(SETTINGS_PATH.read_text(encoding="utf-8")))
        except (json.JSONDecodeError, OSError):
            pass
    return s


def save_settings(s: dict) -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    SETTINGS_PATH.write_text(json.dumps(s, ensure_ascii=False, indent=2), encoding="utf-8")


def active_workers(s: dict) -> list[dict]:
    """사용 중인 작업자 [{name, aliases}]"""
    out = []
    for w in s.get("workers", []):
        name = str(w.get("이름") or "").strip()
        if not name or w.get("사용") is False:
            continue
        aliases = [a.strip() for a in str(w.get("별칭") or "").split(",") if a.strip()]
        out.append({"name": name, "aliases": aliases})
    return out


def can_list(s: dict) -> list[str]:
    return [str(c.get("S/N") or "").strip().upper() for c in s.get("cans", []) if str(c.get("S/N") or "").strip()]
