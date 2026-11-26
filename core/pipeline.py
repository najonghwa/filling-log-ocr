"""판독 실행: 설정의 엔진 방식(local / hybrid / ai)에 따라 OCR → 검증 → 병합."""
from __future__ import annotations

import copy
import os

import numpy as np

from . import form, ocr_ai, ocr_local
from .validate import ROW_KEYS, count_issues, validate

GOOD = ("ok", "fixed", "ditto", "empty")


def _merge(local: dict, ai: dict) -> tuple[dict, int]:
    """로컬 초안에서 '확인 필요'인 칸을 AI 결과가 문제없으면 교체. (병합 초안, 교체한 칸 수)"""
    d = copy.deepcopy(local)
    n = 0
    for k, f in d["header"].items():
        a = ai["header"].get(k)
        if f["status"] == "warn" and a and a["status"] in GOOD and a["value"]:
            d["header"][k] = a; n += 1
    for i, (lr, ar) in enumerate(zip(d["rows"], ai["rows"])):
        if ar is None:
            continue
        if lr is None:  # 로컬은 빈 줄로 봤는데 AI는 값이 있음 → AI 줄 사용 (확인 필요 표시는 유지)
            d["rows"][i] = ar; n += 1
            continue
        # 무게 3칸은 검산이 같이 맞아야 하므로 묶어서 교체
        if lr["check"] != "ok" and ar["check"] == "ok":
            for k in ("tw", "gw", "nw"):
                lr[k] = ar[k]
            lr["check"] = "ok"; n += 3
        for k in ("sn", "p_after", "p_before", "worker"):
            if lr[k]["status"] == "warn" and ar[k]["status"] in GOOD and ar[k]["value"]:
                lr[k] = ar[k]; n += 1
    for i, (f, a) in enumerate(zip(d["checklist"], ai["checklist"])):
        if (f["status"] == "warn" or (f["status"] == "empty" and a["status"] != "empty")) and a["value"]:
            d["checklist"][i] = a; n += 1
    if ai["remark"]["value"]:
        d["remark"] = ai["remark"]; n += 1
    d["engine"] = "로컬+AI"
    return d, n


def run(img: np.ndarray, settings: dict) -> dict:
    """반환: {draft, warped(펴진 원본 or None), messages[list[str]]}"""
    mode = settings.get("engine", "hybrid")
    msgs: list[str] = []
    warped = None
    has_key = bool(settings.get("api_key") or os.environ.get("ANTHROPIC_API_KEY"))
    if mode in ("ai", "hybrid") and not has_key:
        if mode == "ai":
            raise RuntimeError("AI 판독을 쓰려면 설정 > OCR 엔진에 API 키를 넣어 주세요.")
        mode = "local"
        msgs.append("API 키가 없어 로컬 OCR만 사용했습니다 (설정 > OCR 엔진).")

    if mode == "ai":
        warped, _ = form.prepare(img)
        draft = validate(ocr_ai.extract(img, settings), settings)
        msgs.append("AI로 전체 판독했습니다.")
        return {"draft": draft, "warped": warped, "messages": msgs}

    ext = ocr_local.extract(img)
    warped = ext.pop("warped")
    draft = validate(ext, settings)
    issues = count_issues(draft)
    msgs.append(f"로컬 OCR 판독 완료 — 확인 필요 {issues}칸")

    if mode == "hybrid" and (issues > 0 or draft["remark"]["status"] != "empty"):
        try:
            ai_draft = validate(ocr_ai.extract(img, settings), settings)
            draft, n = _merge(draft, ai_draft)
            msgs.append(f"AI 재판독으로 {n}칸 보완 → 확인 필요 {count_issues(draft)}칸")
        except RuntimeError as e:
            msgs.append(f"AI 재판독 생략: {e}")
    return {"draft": draft, "warped": warped, "messages": msgs}
