"""충진일지 양식: 바깥 테두리 찾기 → 반듯하게 펴기 → 칸 위치(템플릿)로 잘라내기.

칸 좌표는 기준 스캔(samples/sample_01.png, 550x774)의 픽셀 좌표로 적었다.
그 스캔에서 바깥 테두리는 (31,44)~(524,768). 다른 스캔은 테두리를 찾아 이 크기에 맞춰 편다.
양식이 바뀌면 이 파일의 숫자만 고치면 된다 (설정 > 양식 칸 위치 확인에서 겹쳐 볼 수 있음).
"""
from __future__ import annotations

import cv2
import numpy as np

REF_X0, REF_Y0, REF_X1, REF_Y1 = 31, 44, 524, 768
REF_W, REF_H = REF_X1 - REF_X0, REF_Y1 - REF_Y0
SCALE = 3  # 펴는 이미지 배율 (저해상도 스캔도 OCR이 잘 읽도록 확대)

ROW_Y = [211, 230, 248, 266, 284, 302, 320]  # 충전 표 1~6번 줄 경계
COL_X = {  # 충전 표 열 경계
    "sn": (53, 128), "tw": (128, 185), "gw": (185, 243), "nw": (243, 300),
    "p_after": (300, 357), "p_before": (357, 412), "worker": (412, 524),
}
CHECK_Y = [446, 463, 480, 497, 514, 531, 548, 564, 581, 598, 615]  # 점검 항목 2~11
CELLS = {
    "date": (150, 66, 345, 107),
    "date_y": (160, 78, 220, 108),   # 인쇄된 '년' 앞
    "date_m": (231, 78, 277, 108),   # '년'과 '월' 사이
    "date_d": (290, 78, 333, 108),   # '월'과 '일' 사이
    "item": (128, 109, 524, 126),
    "filling_weight": (128, 126, 300, 143),
    "customer": (412, 126, 524, 143),
    "batch": (128, 143, 524, 160),
    "lot": (128, 160, 524, 177),
    "total": (243, 320, 524, 339),
    "p02": (128, 384, 185, 403),
    "p03": (185, 384, 243, 403),
    "p05": (243, 384, 300, 403),
    "remark": (31, 632, 524, 768),
    "sign_writer": (357, 61, 412, 109),
    "sign_reviewer": (412, 61, 468, 109),
    "sign_approver": (468, 61, 524, 109),
}
for i in range(6):
    for k, (x0, x1) in COL_X.items():
        CELLS[f"r{i}_{k}"] = (x0, ROW_Y[i], x1, ROW_Y[i + 1])
    CELLS[f"row{i}"] = (31, ROW_Y[i], 524, ROW_Y[i + 1])
for i in range(10):
    CELLS[f"c{i}"] = (357, CHECK_Y[i], 524, CHECK_Y[i + 1])
    CELLS[f"crow{i}"] = (31, CHECK_Y[i], 524, CHECK_Y[i + 1])
CELLS["header"] = (31, 44, 524, 177)


def _order(pts: np.ndarray) -> np.ndarray:
    s, d = pts.sum(1), np.diff(pts, axis=1).ravel()
    return np.array([pts[np.argmin(s)], pts[np.argmin(d)], pts[np.argmax(s)], pts[np.argmax(d)]], dtype=np.float32)


def find_frame(img: np.ndarray):
    """양식 바깥 테두리 네 꼭짓점 (tl,tr,br,bl). 못 찾으면 None."""
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY) if img.ndim == 3 else img
    H, W = gray.shape
    bw = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 15, 10)
    h = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (max(W // 12, 10), 1)))
    v = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, max(H // 40, 10))))
    grid = cv2.dilate(cv2.bitwise_or(h, v), np.ones((3, 3), np.uint8))
    cnts, _ = cv2.findContours(grid, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if not cnts:
        return None
    c = max(cnts, key=cv2.contourArea)
    if cv2.contourArea(c) < 0.3 * H * W:
        return None
    approx = cv2.approxPolyDP(c, 0.02 * cv2.arcLength(c, True), True).reshape(-1, 2)
    if len(approx) != 4:
        approx = cv2.boxPoints(cv2.minAreaRect(c))
    return _order(approx.astype(np.float32))


def warp(img: np.ndarray, corners: np.ndarray) -> np.ndarray:
    W, H = REF_W * SCALE, REF_H * SCALE
    dst = np.array([[0, 0], [W - 1, 0], [W - 1, H - 1], [0, H - 1]], dtype=np.float32)
    M = cv2.getPerspectiveTransform(corners, dst)
    return cv2.warpPerspective(img, M, (W, H), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))


def remove_lines(warped: np.ndarray) -> np.ndarray:
    """표 선을 흰색으로 지운 사본 (칸 경계에 걸친 글씨를 잘 읽기 위해)."""
    gray = cv2.cvtColor(warped, cv2.COLOR_BGR2GRAY)
    bw = cv2.adaptiveThreshold(gray, 255, cv2.ADAPTIVE_THRESH_MEAN_C, cv2.THRESH_BINARY_INV, 25, 12)
    k = 18 * SCALE
    h = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (k, 1)))
    v = cv2.morphologyEx(bw, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_RECT, (1, k)))
    mask = cv2.dilate(cv2.bitwise_or(h, v), np.ones((3, 3), np.uint8))
    out = warped.copy()
    out[mask > 0] = 255
    return out


def crop(warped: np.ndarray, key: str, px: int = 2, py: int = 0) -> np.ndarray:
    """칸 잘라내기. 옆 칸으로 삐져나온 글씨를 위해 좌우는 조금 넉넉하게(px), 위아래는 칸 그대로(py)."""
    x0, y0, x1, y1 = CELLS[key]
    X0 = max(0, (x0 - REF_X0 - px) * SCALE)
    Y0 = max(0, (y0 - REF_Y0 - py) * SCALE + 2)
    X1 = min(warped.shape[1], (x1 - REF_X0 + px) * SCALE)
    Y1 = min(warped.shape[0], (y1 - REF_Y0 + py) * SCALE - 2)
    return warped[Y0:Y1, X0:X1]


def overlay(warped: np.ndarray) -> np.ndarray:
    """칸 위치를 겹쳐 그린 확인용 이미지."""
    out = warped.copy()
    for key, (x0, y0, x1, y1) in CELLS.items():
        if key.startswith(("row", "crow")) or key == "header":
            continue
        color = (0, 140, 255) if key.startswith("r") else (220, 80, 0)
        cv2.rectangle(out, ((x0 - REF_X0) * SCALE, (y0 - REF_Y0) * SCALE),
                      ((x1 - REF_X0) * SCALE, (y1 - REF_Y0) * SCALE), color, 2)
    return out


def prepare(img: np.ndarray):
    """(펴진 원본, 선 지운 이미지) / 테두리를 못 찾으면 (None, None)"""
    corners = find_frame(img)
    if corners is None:
        return None, None
    w = warp(img, corners)
    return w, remove_lines(w)
