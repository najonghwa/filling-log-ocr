"""로컬 OCR (RapidOCR = PaddleOCR 모델을 ONNX로 가볍게 실행). 인터넷 불필요."""
from __future__ import annotations

import logging
from pathlib import Path

import cv2
import numpy as np

from . import form

logging.getLogger("RapidOCR").setLevel(logging.WARNING)

_engines: dict = {}
MODELS = Path(__file__).resolve().parent.parent / "models"


def _engine(lang: str):
    if lang not in _engines:
        from rapidocr import LangRec, ModelType, OCRVersion, RapidOCR
        params = {"Global.log_level": "warning"}
        if lang == "ko":  # 한국어 인식 모델은 PP-OCRv5 mobile 에만 있음
            params.update({"Rec.lang_type": LangRec.KOREAN, "Rec.ocr_version": OCRVersion.PPOCRV5,
                           "Rec.model_type": ModelType.MOBILE})
        # 프로젝트 models/ 폴더의 모델 사용 → 사내망(인터넷 없음)에서도 다운로드 없이 동작
        local = {"Det.model_path": MODELS / "PP-OCRv6_det_small.onnx",
                 "Cls.model_path": MODELS / "ch_ppocr_mobile_v2.0_cls_mobile.onnx",
                 "Rec.model_path": MODELS / ("korean_PP-OCRv5_rec_mobile.onnx" if lang == "ko"
                                             else "PP-OCRv6_rec_small.onnx")}
        params.update({k: str(v) for k, v in local.items() if v.exists()})
        try:
            _engines[lang] = RapidOCR(params=params)
        except Exception:  # 버전에 따라 log_level 키가 없을 수 있음
            params.pop("Global.log_level", None)
            _engines[lang] = RapidOCR(params=params)
    return _engines[lang]


def ink_box(img: np.ndarray):
    """잉크(글씨) 영역 (x0,y0,x1,y1). 점 같은 잡티는 무시. 없으면 None."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    ink = (gray < 150).astype(np.uint8)
    n, _, stats, _ = cv2.connectedComponentsWithStats(ink, 8)
    keep = [s for s in stats[1:] if s[cv2.CC_STAT_AREA] >= 12]
    if not keep:
        return None
    x0 = min(s[0] for s in keep); y0 = min(s[1] for s in keep)
    x1 = max(s[0] + s[2] for s in keep); y1 = max(s[1] + s[3] for s in keep)
    return x0, y0, x1, y1


def read_cell(img: np.ndarray, lang: str = "ch", block: bool = False, ditto_col: bool = False) -> tuple[str, float]:
    """칸 이미지 → (텍스트, 신뢰도 최소값). 빈칸이면 ('', 1.0)

    block=False: 한 줄짜리 칸 → 글씨 영역만 잘라 인식만 수행 (빠르고 정확)
    block=True : 여러 줄(비고·날짜) → 글자 위치 찾기 + 인식
    ditto_col  : 압력·작업자 열. 작은 점 몇 개만 있으면 〃 로 판단
    """
    if img is None or img.size == 0:
        return "", 1.0
    box = ink_box(img)
    if box is None:
        return "", 1.0
    x0, y0, x1, y1 = box
    H, W = img.shape[:2]
    if ditto_col and (y1 - y0) < 0.45 * H and (x1 - x0) < 0.3 * W:
        return "〃", 1.0
    m = 6
    tight = img[max(0, y0 - m):y1 + m, max(0, x0 - m):x1 + m]
    padded = cv2.copyMakeBorder(tight, 16, 16, 24, 24, cv2.BORDER_CONSTANT, value=(255, 255, 255))
    if block:
        r = _engine(lang)(padded, use_cls=False)
        if not r.txts:
            return "", 1.0
        if getattr(r, "boxes", None) is None:
            return " ".join(r.txts).strip(), float(min(r.scores))
        items = sorted(zip(r.boxes, r.txts, r.scores), key=lambda t: (round(t[0][0][1] / 40), t[0][0][0]))
        return " ".join(t for _, t, _ in items).strip(), float(min(s for _, _, s in items))
    r = _engine(lang)(padded, use_det=False, use_cls=False)
    if not r.txts:
        return "", 1.0
    return " ".join(r.txts).strip(), float(min(r.scores))


def extract(img: np.ndarray) -> dict:
    """양식 이미지 → extraction(raw). 테두리를 못 찾으면 ValueError."""
    warped, clean = form.prepare(img)
    if warped is None:
        raise ValueError("양식 테두리를 찾지 못했습니다. 일지 전체가 나오도록 다시 찍거나 스캔해 주세요.")

    def cell(key, lang="ch", block=False, ditto_col=False):
        t, s = read_cell(form.crop(clean, key), lang, block, ditto_col)
        return {"raw": t, "score": s, "source": "로컬"}

    parts = [cell(k) for k in ("date_y", "date_m", "date_d")]
    header = {
        "date": {"raw": "/".join(p["raw"] for p in parts), "score": min(p["score"] for p in parts),
                 "source": "로컬"},
        "item": cell("item"),
        "filling_weight": cell("filling_weight"),
        "customer": cell("customer"),
        "batch": cell("batch"),
        "lot": cell("lot"),
        "total": cell("total"),
        "p02": cell("p02"), "p03": cell("p03"), "p05": cell("p05"),
    }
    rows = []
    for i in range(6):
        rows.append({k: cell(f"r{i}_{k}", "ko" if k == "worker" else "ch",
                             ditto_col=k in ("p_after", "p_before", "worker"))
                     for k in ("sn", "tw", "gw", "nw", "p_after", "p_before", "worker")})
    checklist = [cell(f"c{i}", ditto_col=True) for i in range(10)]
    # 비고는 숫자·영문 위주라 기본 모델로 읽고, 한글 메모는 AI 재판독/직접 확인에 맡김
    remark = cell("remark", "ch", block=True)
    return {"header": header, "rows": rows, "checklist": checklist, "remark": remark,
            "engine": "로컬", "warped": warped}
