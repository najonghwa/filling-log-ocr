"""OCR 원문(raw) → 검증된 초안.

어떤 OCR 엔진을 쓰든 결과는 같은 형태(extraction)로 들어오고,
여기서 검산·S/N 형식·명단 대조·〃 처리를 거쳐 칸마다 상태를 붙인다.

칸(Field) 상태
  ok     : 문제 없음
  fixed  : 자동 보정함 (예: G0→GO, 16av→1bar, 이름을 명단과 맞춤)
  ditto  : 〃(위와 같음) → 윗줄 값 복사
  warn   : 확인 필요. value 안에 '?'가 들어있음
  empty  : 빈칸
"""
from __future__ import annotations

import re
from difflib import SequenceMatcher

from .config import active_workers, can_list

# ---------------------------------------------------------------- 공통

def F(raw="", value=None, status="ok", note="", suggestion="", candidates=None, source=""):
    return {
        "raw": raw or "",
        "value": raw if value is None else value,
        "status": status,
        "note": note,
        "suggestion": suggestion,
        "candidates": candidates or [],
        "source": source,
    }


def _q(s: str) -> str:
    """끝에 '?'를 붙여 확인 필요 표시 (이미 있으면 그대로)."""
    s = s or ""
    return s if "?" in s else s + "?"


# ---------------------------------------------------------------- 한글 자모 유사도

_CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ"
_JUNG = "ㅏㅐㅑㅒㅓㅔㅕㅖㅗㅘㅙㅚㅛㅜㅝㅞㅟㅠㅡㅢㅣ"
_JONG = ["", *"ㄱㄲㄳㄴㄵㄶㄷㄹㄺㄻㄼㄽㄾㄿㅀㅁㅂㅄㅅㅆㅇㅈㅊㅋㅌㅍㅎ"]


def to_jamo(s: str) -> str:
    out = []
    for ch in s:
        c = ord(ch)
        if 0xAC00 <= c <= 0xD7A3:
            i = c - 0xAC00
            out += [_CHO[i // 588], _JUNG[(i % 588) // 28], _JONG[i % 28]]
        elif not ch.isspace():
            out.append(ch)
    return "".join(out)


# 손글씨에서 서로 헷갈리기 쉬운 자모 묶음 (같은 묶음이면 부분 점수)
_LOOKALIKE = [
    set("ㅗㅛㅜㅠㅡ"), set("ㅏㅑㅓㅕㅣ"), set("ㅐㅒㅔㅖ"), set("ㅘㅙㅚㅝㅞㅟㅢ"),
    set("ㅁㅇㅂㅎ"), set("ㄱㅋㄲ"), set("ㄴㄷㄹㅌ"), set("ㅅㅈㅊㅆㅉ"), set("ㅂㅍㅃ"),
]


def _jamo_sim(x: str, y: str) -> float:
    if x == y:
        return 1.0
    if not x or not y:
        return 0.0
    return 0.6 if any(x in g and y in g for g in _LOOKALIKE) else 0.0


def _split(ch: str):
    c = ord(ch) - 0xAC00
    if not 0 <= c <= 11171:
        return None
    return _CHO[c // 588], _JUNG[(c % 588) // 28], _JONG[c % 28]


def _syllable_sim(a: str, b: str) -> float:
    sa, sb = _split(a), _split(b)
    if sa is None or sb is None:
        return 1.0 if a == b else 0.0
    return 0.4 * _jamo_sim(sa[0], sb[0]) + 0.35 * _jamo_sim(sa[1], sb[1]) + 0.25 * _jamo_sim(sa[2], sb[2])


def jamo_similarity(a: str, b: str) -> float:
    """이름 유사도 0~1. 글자 수가 같으면 음절끼리 초성·중성·종성을 비교(닮은꼴 자모는 부분 점수),
    다르면 자모 나열 전체를 비교."""
    a, b = re.sub(r"\s", "", a or ""), re.sub(r"\s", "", b or "")
    if not a or not b:
        return 0.0
    if len(a) == len(b):
        return sum(_syllable_sim(x, y) for x, y in zip(a, b)) / len(a)
    return SequenceMatcher(None, to_jamo(a), to_jamo(b)).ratio()


def match_name(raw: str, settings: dict) -> dict:
    raw = re.sub(r"[^가-힣A-Za-z]", "", raw or "")
    roster = active_workers(settings)
    if not raw:
        return F("", "", "warn", "작업자 칸을 읽지 못함", candidates=[w["name"] for w in roster][:5])
    if not roster:
        return F(raw, _q(raw), "warn", "설정에 작업자 명단이 없어 대조하지 못함")

    scored = []
    for w in roster:
        best = max([jamo_similarity(raw, n) for n in [w["name"], *w["aliases"]]])
        scored.append((best, w["name"]))
    scored.sort(reverse=True)
    best, name = scored[0]
    second = scored[1][0] if len(scored) > 1 else 0.0
    cands = [n for sc, n in scored[:3] if sc >= settings["name_match_low"] * 0.8]
    hi, lo = settings["name_match_high"], settings["name_match_low"]

    if best >= hi or (best >= 0.6 and best - second >= 0.25):
        if name == raw:
            return F(raw, name, "ok", candidates=cands)
        return F(raw, name, "fixed", f"'{raw}'로 읽힘 → 명단의 '{name}' (유사도 {best:.0%})", candidates=cands)
    if best >= lo:
        return F(raw, _q(name), "warn", f"'{raw}'로 읽힘. '{name}'일 가능성 {best:.0%}", suggestion=name, candidates=cands)
    return F(raw, _q(raw), "warn", f"명단에 비슷한 이름 없음 (가장 가까운 '{name}' {best:.0%})", candidates=cands)


# ---------------------------------------------------------------- 숫자

_NUM_FIX = str.maketrans({"O": "0", "o": "0", "D": "0", "l": "1", "I": "1", "|": "1", "i": "1",
                          "S": "5", "s": "5", "B": "8", "Z": "2", "z": "2", "g": "9", "q": "9",
                          ",": ".", "·": ".", "-": "."})


def parse_number(raw: str):
    """'24.7l' → (24.71, '24.71') / 실패 시 (None, 정리된 문자열)"""
    t = (raw or "").strip().replace(" ", "")
    t = re.sub(r"(kg|KG|Kg|k9|ka)$", "", t)
    t = t.translate(_NUM_FIX)
    t = re.sub(r"\.{2,}", ".", t).strip(".")
    m = re.search(r"-?\d+(\.\d+)?", t)
    if not m:
        return None, t
    return float(m.group(0)), m.group(0)


def _fmt_like(x: float, like: str) -> str:
    dec = len(like.split(".")[1]) if "." in like else 2
    dec = max(dec, 2) if abs(x - round(x, 1)) > 1e-9 else dec
    return f"{x:.{dec}f}"


def _mask_diff(read: str, expected: str):
    """같은 길이면 다른 글자 위치를 '?'로. 1~2글자만 다를 때만."""
    if len(read) != len(expected):
        return None
    diff = [i for i, (a, b) in enumerate(zip(read, expected)) if a != b]
    if not 1 <= len(diff) <= 2:
        return None
    return "".join("?" if i in diff else c for i, c in enumerate(read))


def num_of(value: str):
    """칸 값 → 숫자. 끝의 '?'(값 전체가 애매)는 무시, 중간 '?'(글자 모름)이면 None."""
    v = (value or "").strip().rstrip("?")
    if not v or "?" in v:
        return None
    return parse_number(v)[0]


def number_field(raw: str, score: float, settings: dict, unit_note="") -> dict:
    if not (raw or "").strip():
        return F("", "", "empty")
    if "?" in raw:
        return F(raw, raw.strip(), "warn", "판독 시 애매한 글자로 표시됨")
    val, txt = parse_number(raw)
    if val is None:
        return F(raw, _q(raw), "warn", "숫자로 읽지 못함")
    st = "ok" if txt == raw.strip() else "fixed"
    note = f"'{raw}' → {txt}" if st == "fixed" else ""
    if score < settings["ocr_score_threshold"]:
        return F(raw, _q(txt), "warn", f"인식 신뢰도 낮음 ({score:.0%})")
    return F(raw, txt, st, note)


# ---------------------------------------------------------------- 〃 (위와 같음)

_DITTO_RE = re.compile(r"^[\"“”〃'‘’`,.\-~=/\\|:;^]{1,4}$")


def is_ditto(raw: str) -> bool:
    s = (raw or "").strip().replace(" ", "")
    return bool(_DITTO_RE.match(s)) or s in {"11", "14", "4", "n", "u", "ll", "\"\"", "〃〃"}


DITTO = "〃"


def apply_ditto(raw: str, prev: dict | None, row_filled: bool):
    """〃 표시(또는 채워진 줄의 빈칸)면 값이 '〃'인 Field 반환. 해당 없으면 None.
    '〃'는 저장할 때 윗줄의 (수정된) 값으로 바뀐다 → 윗줄만 고치면 아래도 따라감."""
    if prev is None or not prev.get("value") or not row_filled:
        return None
    if (raw or "").strip() == "":
        return F("", DITTO + "?", "warn", "빈칸 → 윗줄과 같다고 추정 (〃 표시를 못 읽었을 수 있음)",
                 suggestion=DITTO)
    if is_ditto(raw):
        return F(raw, DITTO, "ditto", "윗줄과 같음")
    return None


def resolve_ditto(rows: list[dict | None], key: str) -> None:
    """rows[i][key] 문자열 값 중 '〃'를 윗줄 값으로 치환 (저장 직전 사용). rows 원소는 {key: str}"""
    prev = None
    for r in rows:
        if not r:
            continue
        if r.get(key, "").strip() == DITTO and prev is not None:
            r[key] = prev
        prev = r.get(key, prev)


# ---------------------------------------------------------------- 압력

def pressure_field(raw: str, settings: dict) -> dict:
    t = (raw or "").strip().lower().replace(" ", "")
    if not t:
        return F("", "", "empty")
    if "?" in t:
        return F(raw, raw.strip(), "warn", "판독 시 애매한 글자로 표시됨")
    if t[:1] in "il|":  # 손글씨 1 을 i/l 로 읽는 경우
        t = "1" + t[1:]
    m = re.match(r"^(-?\d+(?:\.\d+)?)(.*)$", t)
    if not m:
        return F(raw, _q(raw), "warn", "압력 값을 읽지 못함")
    num, rest = m.group(1), m.group(2)
    lo, hi = settings["pressure_min"], settings["pressure_max"]
    fixed = False
    # 'b'를 '6'으로 읽는 경우가 많음: 1bar → 16av
    if not (lo <= float(num) <= hi) and len(num) > 1 and num.endswith("6") and rest:
        num, fixed = num[:-1], True
    if not (lo <= float(num) <= hi):
        return F(raw, _q(f"{num}bar"), "warn", f"압력 범위({lo}~{hi}bar) 밖")
    val = f"{num}bar"
    if fixed or val != t:
        return F(raw, val, "fixed", f"'{raw}' → {val}")
    return F(raw, val, "ok")


# ---------------------------------------------------------------- S/N

def _lev(a: str, b: str) -> int:
    """편집 거리 (글자 추가·삭제·바꿈 횟수)"""
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def sn_field(raw: str, settings: dict) -> dict:
    prefix, ndig = settings["sn_prefix"].upper(), int(settings["sn_digits"])
    t = (raw or "").strip().upper().replace(" ", "")
    if not t:
        return F("", "", "empty")
    t = re.sub(r"[—–_~=]", "-", t)
    # 숫자 부분: 접두어 뒤 숫자들 (O→0 등 보정)
    body = t[len(prefix):] if t.startswith(prefix) else re.sub(r"^[A-Z0-9]{1,3}-", "", t)
    digits = body.translate(str.maketrans({"O": "0", "D": "0", "I": "1", "L": "1", "S": "5", "B": "8", "Z": "2"}))
    digits = re.sub(r"[^0-9?]", "", digits)

    if len(digits) == ndig and "?" in digits:
        value = prefix + digits
        cans = can_list(settings)
        pat = re.compile("^" + re.escape(prefix) + digits.replace("?", "[0-9]") + "$")
        hits = [c for c in cans if pat.match(c)]
        if len(hits) == 1:
            return F(raw, value, "warn", f"애매한 글자 있음. 캔 목록에 맞는 번호 '{hits[0]}' 하나 있음",
                     suggestion=hits[0], candidates=hits)
        return F(raw, value, "warn", "판독 시 애매한 글자로 표시됨", candidates=hits[:3])
    if len(digits) == ndig:
        value = prefix + digits
        status, note = ("ok", "") if value == t else ("fixed", f"'{raw}' → {value}")
    else:
        # 자릿수가 다르면 어디가 틀렸는지 모름 → 끝에 '?'
        value = _q(prefix + digits)
        status, note = "warn", f"숫자 {ndig}자리여야 하는데 {len(digits)}자리로 읽힘"

    cans = can_list(settings)
    if cans and status != "warn":
        if value in cans:
            return F(raw, value, status, note)
        close = sorted(cans, key=lambda c: -SequenceMatcher(None, c, value).ratio())
        one_off = [c for c in cans if len(c) == len(value) and sum(a != b for a, b in zip(c, value)) == 1]
        if len(one_off) == 1:
            masked = _mask_diff(value, one_off[0]) or _q(value)
            return F(raw, masked, "warn", f"등록되지 않은 S/N. 한 글자 차이로 '{one_off[0]}' 있음",
                     suggestion=one_off[0], candidates=close[:3])
        return F(raw, _q(value), "warn", "캔 S/N 목록에 없는 번호", candidates=close[:3])
    if cans and status == "warn":
        close = sorted(cans, key=lambda c: -SequenceMatcher(None, c, value).ratio())
        near = [c for c in cans if _lev(c, value.rstrip("?")) == 1]
        if len(near) == 1:
            return F(raw, value, status, note + f" → 캔 목록의 '{near[0]}'와 한 글자 차이",
                     suggestion=near[0], candidates=close[:3])
        return F(raw, value, status, note, candidates=close[:3])
    return F(raw, value, status, note)


# ---------------------------------------------------------------- 검산 N.W = G.W - T.W

def check_weights(row: dict, settings: dict) -> str:
    """row의 tw/gw/nw Field를 검산 결과에 맞게 갱신하고, 요약 문자열을 돌려준다."""
    tol = settings["calc_tolerance"]
    # '?'(신뢰도 낮음 표시)를 떼고 읽은 숫자로 검산
    raw_vals = {k: num_of(row[k]["value"]) for k in ("tw", "gw", "nw")}

    tw, gw, nw = raw_vals["tw"], raw_vals["gw"], raw_vals["nw"]
    if None not in (tw, gw, nw):
        diff = round(gw - tw - nw, 3)
        if abs(diff) <= tol:
            # 검산 통과 → 신뢰도가 낮아 '?'였던 칸도 확정
            for k in ("tw", "gw", "nw"):
                f = row[k]
                if f["status"] == "warn" and "신뢰도" in f["note"]:
                    f["value"] = f["value"].replace("?", "")
                    f["status"] = "fixed"
                    f["note"] = "신뢰도는 낮았지만 검산 일치로 확정"
            return "ok"
        # 어느 칸이 틀렸는지 추정: 계산값이 읽은 값과 1~2글자만 다르면 그 칸
        expected = {"tw": gw - nw, "gw": tw + nw, "nw": gw - tw}
        hits = []
        for k, e in expected.items():
            read = parse_number(row[k]["value"].rstrip("?"))[1]
            exp_s = _fmt_like(e, read)
            masked = _mask_diff(read, exp_s)
            if masked:
                hits.append((masked.count("?"), k, masked, exp_s))
        # 가장 적은 글자만 바꾸면 맞는 칸이 하나뿐이면 그 칸이 틀린 것으로 본다
        best = [h for h in hits if hits and h[0] == min(x[0] for x in hits)]
        if len(best) == 1:
            _, k, masked, exp_s = best[0]
            row[k].update(value=masked, status="warn", suggestion=exp_s,
                          note=f"검산 불일치 → 이 칸이 {exp_s}일 가능성 (G.W − T.W = N.W)")
            return f"검산 불일치: {k.upper()} 추정 {exp_s}"
        for k in ("tw", "gw", "nw"):
            row[k].update(value=_q(row[k]["value"]), status="warn",
                          note=f"검산 불일치: G.W − T.W − N.W = {diff:+.2f}kg")
        return f"검산 불일치 ({diff:+.2f}kg)"
    # 하나만 비었으면 계산값 제안
    missing = [k for k in ("tw", "gw", "nw") if raw_vals[k] is None]
    if len(missing) == 1:
        k = missing[0]
        e = {"tw": (gw or 0) - (nw or 0), "gw": (tw or 0) + (nw or 0), "nw": (gw or 0) - (tw or 0)}[k]
        cur = row[k]["value"]
        es = f"{e:.2f}"
        if "?" in cur.rstrip("?") and len(cur) == len(es) and all(a == "?" or a == b for a, b in zip(cur, es)):
            row[k].update(status="warn", suggestion=es, note=f"애매한 글자 있음. 계산값 {es}과 형태 일치")
        else:
            row[k].update(value=cur or "?", status="warn", suggestion=es, note=f"못 읽음. 계산값 {es}")
        return f"{k.upper()} 확인 필요 (계산값 {es})"
    return "검산 불가"


# ---------------------------------------------------------------- 머리글

def date_field(raw: str, score: float = 1.0, threshold: float = 0.8) -> dict:
    """raw = '년/월/일' (각 칸을 따로 읽은 값)"""
    fix = str.maketrans({"O": "0", "o": "0", "l": "1", "I": "1", "i": "1", "|": "1", "S": "5", "B": "8"})
    parts = [("" if "?" in p else re.sub(r"\D", "", p.translate(fix))) for p in (raw or "").split("/")]
    parts += [""] * (3 - len(parts))
    y, m, d = parts[:3]
    ok_y = y.isdigit() and (len(y) == 2 or (len(y) == 4 and y.startswith("20")))
    ok_m = m.isdigit() and 1 <= int(m) <= 12
    ok_d = d.isdigit() and 1 <= int(d) <= 31
    ys = (("20" + y) if len(y) == 2 else y) if ok_y else "????"
    ms = f"{int(m):02d}" if ok_m else "??"
    ds = f"{int(d):02d}" if ok_d else "??"
    value = f"{ys}-{ms}-{ds}"
    if not (ok_y and ok_m and ok_d):
        return F(raw, value, "warn", "날짜 일부를 읽지 못함 (YYYY-MM-DD)")
    if score < threshold:
        return F(raw, value + "?", "warn", f"인식 신뢰도 낮음 ({score:.0%})")
    return F(raw, value, "ok")


def product_field(raw: str, settings: dict) -> dict:
    names = [str(p.get("제품명") or "").strip() for p in settings.get("products", []) if p.get("제품명")]
    t = re.sub(r"\s", "", raw or "").upper()
    if not t:
        return F("", "?", "warn", "품목을 읽지 못함", candidates=names)
    if not names:
        return F(raw, t, "ok")
    best = max(names, key=lambda n: SequenceMatcher(None, n.upper(), t).ratio())
    sc = SequenceMatcher(None, best.upper(), t).ratio()
    if sc == 1:
        return F(raw, best, "ok", candidates=names)
    if sc >= 0.7:
        return F(raw, best, "fixed", f"'{raw}' → 제품 목록의 '{best}'", candidates=names)
    return F(raw, _q(t), "warn", "제품 목록에 없는 품목", candidates=names)


def filling_weight_parse(raw: str):
    m = re.search(r"([A-Za-z가-힣]+)\s*[:：]?\s*(\d+(?:[.,]\d+)?)", raw or "")
    if not m:
        return None, None
    return m.group(1).upper(), float(m.group(2).replace(",", "."))


def text_field(raw: str, score: float, settings: dict) -> dict:
    raw = (raw or "").strip()
    if not raw:
        return F("", "", "empty")
    if score < settings["ocr_score_threshold"]:
        return F(raw, _q(raw), "warn", f"인식 신뢰도 낮음 ({score:.0%})")
    return F(raw, raw, "ok")


def checklist_field(raw: str, score: float, spec: dict, settings: dict) -> dict:
    f = text_field(raw, score, settings)
    if f["status"] == "empty":
        return f
    v, _ = parse_number(raw)
    lo, hi = spec.get("최소"), spec.get("최대")
    if v is not None and (lo is not None or hi is not None):
        if (lo is not None and v < lo) or (hi is not None and v > hi):
            f.update(status="warn", value=_q(f["value"]), note=f"기준({spec.get('기준')}) 벗어남 — 오인식 또는 실제 이상")
    return f


# ---------------------------------------------------------------- 전체

ROW_KEYS = ("sn", "tw", "gw", "nw", "p_after", "p_before", "worker")


def validate(ext: dict, settings: dict) -> dict:
    """extraction(raw) → draft(검증된 Field들)"""
    h = ext["header"]
    sc = lambda d: d.get("score", 1.0)

    header = {
        "date": date_field(h["date"]["raw"], sc(h["date"]), settings["ocr_score_threshold"]),
        "item": product_field(h["item"]["raw"], settings),
        "filling_weight": text_field(h["filling_weight"]["raw"], sc(h["filling_weight"]), settings),
        "customer": text_field(h["customer"]["raw"], sc(h["customer"]), settings),
        "batch": text_field(h["batch"]["raw"], sc(h["batch"]), settings),
        "lot": text_field(h["lot"]["raw"], sc(h["lot"]), settings),
    }
    for k in ("p02", "p03", "p05"):
        header[k] = number_field(h[k]["raw"], sc(h[k]), settings)

    # 기준 충전량: Filling Weight 칸에서, 없으면 제품 설정에서
    cust, target = filling_weight_parse(header["filling_weight"]["value"])
    prod = next((p for p in settings.get("products", []) if p.get("제품명") == header["item"]["value"]), None)
    if target is None and prod:
        target = prod.get("기준충전량(kg)")
    tolw = (prod or {}).get("허용오차(kg)") or 0.3
    if not header["customer"]["value"] and (cust or prod):
        c = cust or (prod or {}).get("고객사", "")
        header["customer"] = F("", c, "fixed", "Filling Weight 칸/제품 설정에서 가져옴")

    rows, prev = [], None
    seen_sn = {}
    for i, r in enumerate(ext["rows"]):
        filled = any((r[k]["raw"] or "").strip() for k in ("sn", "tw", "gw", "nw"))
        if not filled:
            rows.append(None)
            continue
        row = {
            "sn": sn_field(r["sn"]["raw"], settings),
            "tw": number_field(r["tw"]["raw"], sc(r["tw"]), settings),
            "gw": number_field(r["gw"]["raw"], sc(r["gw"]), settings),
            "nw": number_field(r["nw"]["raw"], sc(r["nw"]), settings),
        }
        for k in ("p_after", "p_before"):
            d = apply_ditto(r[k]["raw"], prev and prev[k], True)
            row[k] = d or pressure_field(r[k]["raw"], settings)
        d = apply_ditto(r["worker"]["raw"], prev and prev["worker"], True)
        if d and d["status"] == "warn" and prev and prev["worker"]["status"] in ("ok", "fixed", "ditto"):
            d["note"] = "빈칸 → 윗줄 작업자로 추정"
        row["worker"] = d or match_name(r["worker"]["raw"], settings)
        row["check"] = check_weights(row, settings)

        sn = row["sn"]["value"]
        if sn and "?" not in sn:
            if sn in seen_sn:
                row["sn"].update(status="warn", value=_q(sn), note=f"{seen_sn[sn]}번 줄과 같은 S/N")
            seen_sn[sn] = i + 1
        nwv = num_of(row["nw"]["value"])
        if target and nwv is not None and abs(nwv - target) > tolw and row["nw"]["status"] != "warn":
            row["nw"].update(status="warn", value=_q(row["nw"]["value"]),
                             note=f"기준 충전량 {target}kg ± {tolw}kg 벗어남")
        for k in ("sn", "tw", "gw", "nw", "p_after", "p_before", "worker"):
            row[k]["source"] = r[k].get("source", "")
        rows.append(row)
        prev = row

    # 총 충전량: 비었으면 N.W 합계
    nws = [num_of(r["nw"]["value"]) for r in rows if r]
    total_calc = round(sum(v for v in nws if v is not None), 2)
    tf = number_field(h["total"]["raw"], sc(h["total"]), settings)
    if tf["status"] == "empty":
        tf = F("", f"{total_calc:.2f}", "fixed", "빈칸 → N.W 합계로 자동 계산")
    else:
        tv = num_of(tf["value"])
        if tv is not None and abs(tv - total_calc) > 0.05:
            tf.update(status="warn", value=_q(tf["value"]), suggestion=f"{total_calc:.2f}",
                      note=f"N.W 합계({total_calc:.2f})와 다름")
    header["total"] = tf

    checklist = []
    specs = settings.get("checklist", [])
    for i, c in enumerate(ext["checklist"]):
        spec = specs[i] if i < len(specs) else {}
        checklist.append(checklist_field(c["raw"], sc(c), spec, settings))

    rm = dict(ext["remark"])
    junk = rm.get("source") != "AI" and (rm["raw"] or "").strip() and len(re.sub(r"\W", "", rm["raw"])) < 3
    remark = F(rm["raw"], "", "warn", "메모가 있는 것 같지만 로컬 OCR로 읽지 못함 — 원본 보고 입력하세요") if junk else F(rm["raw"], rm["raw"], "ok" if rm.get("source") == "AI" and "?" not in rm["raw"] else "warn",
               "자유 메모는 원본과 꼭 대조하세요") if (rm["raw"] or "").strip() else F("", "", "empty")
    remark["source"] = rm.get("source", "")

    for k, f in header.items():
        f["source"] = f["source"] or h.get(k, {}).get("source", "")

    return {"header": header, "rows": rows, "checklist": checklist, "remark": remark,
            "target": target, "engine": ext.get("engine", "")}


def count_issues(draft: dict) -> int:
    n = sum(f["status"] == "warn" for f in draft["header"].values())
    n += sum(r[k]["status"] == "warn" for r in draft["rows"] if r for k in ROW_KEYS)
    n += sum(f["status"] == "warn" for f in draft["checklist"])
    n += draft["remark"]["status"] == "warn"
    return n
