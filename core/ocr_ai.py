"""AI(Claude) 판독. 일지 이미지를 보내 칸별 글자를 JSON으로 받는다.

'?' 판단은 AI의 자체 판단(애매한 글자는 ?로 쓰라고 지시)이라 보정된 확률은 아니다.
그래서 결과는 로컬 OCR과 똑같이 validate.py 의 검산·명단 대조를 다시 거친다.
"""
from __future__ import annotations

import base64
import json

import anthropic
import cv2
import numpy as np

ROW = {
    "type": "object",
    "properties": {k: {"type": "string"} for k in ("sn", "tw", "gw", "nw", "p_after", "p_before", "worker")},
    "required": ["sn", "tw", "gw", "nw", "p_after", "p_before", "worker"],
    "additionalProperties": False,
}
SCHEMA = {
    "type": "object",
    "properties": {
        "date_year": {"type": "string"}, "date_month": {"type": "string"}, "date_day": {"type": "string"},
        "item": {"type": "string"}, "filling_weight": {"type": "string"}, "customer": {"type": "string"},
        "batch": {"type": "string"}, "lot": {"type": "string"},
        "rows": {"type": "array", "items": ROW},
        "total": {"type": "string"},
        "p02": {"type": "string"}, "p03": {"type": "string"}, "p05": {"type": "string"},
        "checklist": {"type": "array", "items": {"type": "string"}},
        "remark": {"type": "string"},
    },
    "required": ["date_year", "date_month", "date_day", "item", "filling_weight", "customer", "batch", "lot",
                 "rows", "total", "p02", "p03", "p05", "checklist", "remark"],
    "additionalProperties": False,
}

PROMPT = """이 이미지는 공장의 'TMDSO 충전 조업 일지' 양식 스캔이며, 칸 안의 값은 작업자가 손으로 썼습니다.
각 칸에 적힌 글자를 보이는 그대로 옮겨 적어 주세요.

규칙
- 보이는 글자만 적습니다. 계산하거나 다른 칸을 보고 고치거나 추측해서 채우지 마세요 (검산은 프로그램이 따로 합니다).
- 확실하지 않은 글자는 그 글자 하나만 '?'로 바꿔 적습니다. 예: 24.72 중 7이 애매하면 "24.?2".
- '〃' 또는 "" 같은 '위와 같음' 표시는 "〃" 로 적습니다.
- 빈칸은 "" 로 둡니다.
- 인쇄된 글자(항목 이름, 단위 안내 등)는 값이 아닙니다. 단, ITEM 과 Filling Weight 칸의 인쇄된 값은 그대로 적습니다.

칸 설명
- date_year/date_month/date_day: 맨 위 '__년 __월 __일'의 손글씨 숫자
- item: ITEM 칸 값 / filling_weight: Filling Weight 칸 값 (예: "1. SKHY : 13.49kg") / customer: Customer 칸 값
- batch, lot: Batch No, Lot No 칸 값
- rows: 충전 표 1~6번 줄을 순서대로 정확히 6개. sn=S/N, tw=T.W, gw=G.W, nw=N.W,
  p_after=조립 후 압력, p_before=충전 전 압력, worker=작업자 이름
- total: '총 충전량' 칸 값
- p02/p03/p05: Liquid Particle 의 0.2μm/0.3μm/0.5μm 아래 EA 칸 값
- checklist: Check List 의 2~11번 항목 Result 칸 값을 순서대로 정확히 10개
- remark: Remark 칸 아래 자유 메모 전체 (줄바꿈은 ' / ' 로)"""


def _image_block(img: np.ndarray) -> dict:
    h, w = img.shape[:2]
    s = 2000 / max(h, w)
    if s < 1:
        img = cv2.resize(img, None, fx=s, fy=s, interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".png", img)
    return {"type": "image", "source": {"type": "base64", "media_type": "image/png",
                                       "data": base64.standard_b64encode(buf.tobytes()).decode()}}


def call_claude(img: np.ndarray, settings: dict) -> dict:
    """원시 JSON(dict) 반환. 실패 시 RuntimeError(사용자에게 보여줄 한국어 메시지)."""
    try:
        client = anthropic.Anthropic(api_key=settings.get("api_key") or None)
        resp = client.beta.messages.create(
            model=settings.get("model") or "claude-opus-5-5",
            max_tokens=16000,
            # 안전 분류기가 드물게 거절할 때 서버가 다른 모델로 자동 재시도
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",
            output_config={"format": {"type": "json_schema", "schema": SCHEMA}},
            messages=[{"role": "user", "content": [_image_block(img), {"type": "text", "text": PROMPT}]}],
        )
    except anthropic.AuthenticationError:
        raise RuntimeError("API 키가 올바르지 않습니다. 설정 > OCR 엔진에서 확인하세요.")
    except anthropic.PermissionDeniedError:
        raise RuntimeError("이 API 키로는 해당 모델을 쓸 권한이 없습니다.")
    except anthropic.RateLimitError:
        raise RuntimeError("API 요청 한도를 넘었습니다. 잠시 후 다시 시도하세요.")
    except anthropic.APIStatusError as e:
        raise RuntimeError(f"AI 판독 실패 (HTTP {e.status_code}): {e.message}")
    except anthropic.APIConnectionError:
        raise RuntimeError("인터넷 연결을 확인하세요 (AI 서버에 연결하지 못함).")
    except anthropic.AnthropicError as e:
        raise RuntimeError(f"AI 판독 준비 실패: {e}")

    if resp.stop_reason == "refusal":
        raise RuntimeError("AI가 이 이미지 판독을 거절했습니다. 로컬 OCR 결과를 사용하세요.")
    if resp.stop_reason == "max_tokens":
        raise RuntimeError("AI 응답이 잘렸습니다. 다시 시도하세요.")
    text = next((b.text for b in resp.content if b.type == "text"), "")
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        raise RuntimeError("AI 응답을 해석하지 못했습니다. 다시 시도하세요.")


def to_extraction(data: dict) -> dict:
    """Claude JSON → validate.py 가 받는 extraction 형식"""
    def f(v):
        v = (v or "").strip()
        return {"raw": v, "score": 0.5 if "?" in v else 1.0, "source": "AI"}

    rows = list(data.get("rows") or [])[:6]
    rows += [{}] * (6 - len(rows))
    checklist = list(data.get("checklist") or [])[:10]
    checklist += [""] * (10 - len(checklist))
    date = "/".join((data.get(k) or "").strip() for k in ("date_year", "date_month", "date_day"))
    return {
        "header": {
            "date": {"raw": date, "score": 0.5 if "?" in date else 1.0, "source": "AI"},
            **{k: f(data.get(k)) for k in ("item", "filling_weight", "customer", "batch", "lot",
                                           "total", "p02", "p03", "p05")},
        },
        "rows": [{k: f(r.get(k)) for k in ("sn", "tw", "gw", "nw", "p_after", "p_before", "worker")} for r in rows],
        "checklist": [f(c) for c in checklist],
        "remark": f(data.get("remark")),
        "engine": "AI",
    }


def extract(img: np.ndarray, settings: dict) -> dict:
    return to_extraction(call_claude(img, settings))
