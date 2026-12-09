"""Decide a clip's events from its words + the editor's/Claude's picks (engine v3). Pure function, no I/O.

Learned from Phill's "Cortes pregação" references (edit-styles/inbox/*/BREAKDOWN.md):
  - framing changes ONLY on hard cuts: wide (static) and tight punch-ins (face-tracked), never animated zoom pumping;
    a punch-in lands on the emphasis word; shots run ~1.5-4.5 s
  - one white flash (7 frames) + whoosh on the biggest sentence turns, 2-3 per clip
  - B&W + radio voice once, on a quoted line
  - full-screen cards: flat near-black, hard cut in/out; a swell leads in, a sub boom leads out
  - captions small and plain, ONE big italic serif word per phrase

Input: words in clip seconds, duration, segments, extra (clip seconds): enfase [words], cartoes [{from,to,text}],
radio [{from,to}], pb [{from,to}], flash [{from}], music {sound?, gain_db?}. v3 = style/clips.json "v3".
Output: words, shots, cards, fx, radio, sfx, music. The fine-tune editor edits this output directly.
"""
import re

STOP = {"a", "o", "as", "os", "e", "de", "do", "da", "dos", "das", "em", "no", "na", "nos", "nas", "um", "uma", "uns",
        "umas", "que", "se", "pra", "para", "por", "pelo", "pela", "com", "ao", "aos", "à", "às", "mas", "ou", "lhe",
        "me", "te", "é", "foi", "isso", "esse", "essa", "este", "esta", "tá", "né", "eu", "ele", "ela", "você", "vocês"}
KEEP_CAPS = {"deus", "jesus", "cristo", "senhor", "espírito", "santo", "pai", "bíblia"}
END = re.compile(r"[.!?…]$")


def norm(w):
    return re.sub(r"[^\wà-ü]", "", w.lower())


def r3(x):
    return round(float(x), 3)


def direct(words, dur, extra, v3, segments=(), title=""):
    cap, cam, fxc, sx = v3.get("captions", {}), v3.get("camera", {}), v3.get("fx", {}), v3.get("sfx", {})
    want = {norm(x) for w in extra.get("enfase") or [] for x in str(w).split()}
    left = cap.get("accent_max", 3)
    out = []
    for w in words:
        k = norm(w["w"])
        hot = bool(left and want and k in want)
        left -= hot
        t = w["w"] if k in KEEP_CAPS else w["w"].lower()
        out.append({"w": t.strip(), "s": w["s"], "e": w["e"], "role": "hot" if hot else "small" if k in STOP else "body"})
    # caption groups: up to max_words; break on sentence end, a pause, or around the emphasis word (it stands alone)
    g, n_in, mx = 0, 0, cap.get("max_words", 3)
    for i, w in enumerate(out):
        p = out[i - 1] if i else None
        if p is not None and (n_in >= mx or END.search(p["w"]) or w["s"] - p["e"] > 0.45 or p["role"] == "hot"):  # the serif word closes its phrase
            g, n_in = g + 1, 0
        w["g"], n_in = g, n_in + 1
    for w in out:
        w["slot"] = cap.get("y", 0.5)

    # ---- shots: hard cuts at every speech segment start, extra cuts in long shots, punch-in on emphasis ----
    lead = cam.get("punch_lead", 0.06)
    cuts = sorted({r3(s["at"]) for s in segments} | {0.0})
    longest = cam.get("max_shot", 4.5)
    pauses = [r3(out[i]["s"] - 0.03) for i in range(1, len(out))
              if out[i]["s"] - out[i - 1]["e"] > 0.18 or END.search(out[i - 1]["w"])]
    filled = []
    for a, b in zip(cuts, cuts[1:] + [dur]):
        filled.append(a)
        t = a
        while b - t > longest:  # split at a pause near the middle of what's left
            cand = [p for p in pauses if t + 1.5 < p < b - 1.2] or                    [r3(w["s"] - 0.02) for w in out if t + 1.5 < w["s"] < b - 1.2]  # no pause: cut before a word
            if not cand:
                break
            t = min(cand, key=lambda p: abs(p - (t + min(longest, (b - t) / 2))))
            filled.append(t)
    hot_cuts = [r3(max(0.0, w["s"] - lead)) for w in out if w["role"] == "hot"]
    filled = sorted(set(filled) | set(hot_cuts))
    merged = []
    for t in filled:
        if merged and t - merged[-1] < cam.get("min_shot", 1.1) and t not in hot_cuts:
            continue
        if merged and t in hot_cuts and t - merged[-1] < 0.5:
            merged[-1] = t  # the punch replaces a cut right before it
            continue
        merged.append(t)
    shots, tight = [], False
    for i, s in enumerate(merged):
        e = merged[i + 1] if i + 1 < len(merged) else dur
        tight = True if s in hot_cuts else (not tight)
        shots.append({"s": r3(s), "e": r3(e), "scale": cam.get("tight", 1.4) if tight else cam.get("wide", 1.0),
                      "track": tight})
    for i in range(1, len(shots)):  # a punch-in must read as a punch: the shot before it goes wide
        if shots[i]["s"] in hot_cuts and shots[i - 1]["track"]:
            shots[i - 1].update(scale=cam.get("wide", 1.0), track=False)

    cards, fx, sfx, radio = [], [], [], []
    # ---- cards ----
    cc = v3.get("cards", {})
    for c in extra.get("cartoes") or []:
        s = float(c["from"])
        e = max(min(float(c["to"]), s + cc.get("max_seconds", 3.0)), s + cc.get("min_seconds", 1.6))
        if not c.get("text"):
            continue
        cards.append({"s": r3(s), "e": r3(min(e, dur)), "text": c["text"], "style": c.get("style", cc.get("default", "black"))})
        sfx += [{"t": r3(max(0, s - sx.get("swell_lead", 0.75))), "sound": "riser", "gain_db": sx.get("swell_db", -14)},
                {"t": r3(max(0, e - 0.15)), "sound": "boom", "gain_db": sx.get("boom_db", -8)}]
    # ---- radio voice + B&W (quoted lines) ----
    for r in extra.get("radio") or []:
        s, e = float(r["from"]), float(r["to"])
        if e - s > 0.3:
            radio.append({"s": r3(s), "e": r3(e)})
            fx.append({"kind": "bw", "s": r3(s), "e": r3(e)})
    for r in extra.get("pb") or []:
        s, e = float(r["from"]), float(r["to"])
        if e - s > 0.3:
            fx.append({"kind": "bw", "s": r3(s), "e": r3(e)})
    # ---- flashes: given ones, else the biggest sentence turns (on a cut, after a sentence end), spaced out ----
    flashes = [float(f["from"]) for f in extra.get("flash") or []]
    n_auto = fxc.get("auto_flash", 2)
    if not flashes and n_auto:
        turns = []
        for sh in shots[1:]:
            prev = [w for w in out if w["e"] <= sh["s"] + 0.05]
            if prev and END.search(prev[-1]["w"]) and 2.5 < sh["s"] < dur - 3:
                nxt = min((w["s"] for w in out if w["s"] >= sh["s"] - 0.05), default=dur)
                turns.append((nxt - prev[-1]["e"], sh["s"]))
        for _, t in sorted(turns, reverse=True):
            busy = any(c["s"] - 1.5 < t < c["e"] + 1.5 for c in cards)
            if not busy and all(abs(t - f) > fxc.get("flash_spacing", 8) for f in flashes):
                flashes.append(t)
            if len(flashes) >= n_auto:
                break
    for t in sorted(flashes):
        fx.append({"kind": "flash", "s": r3(t), "frames": fxc.get("flash_frames", 7), "color": fxc.get("flash_color", "#ffffff")})
        sfx += [{"t": r3(max(0, t - 0.22)), "sound": "whoosh", "gain_db": sx.get("whoosh_db", -11)},
                {"t": r3(t), "sound": "flash", "gain_db": sx.get("flash_db", -13)}]
    mu = dict(v3.get("music", {}))
    mu.update(extra.get("music") or {})
    music = {"sound": mu.get("sound", "music"), "gain_db": mu.get("gain_db", -24), "fade_in": mu.get("fade_in", 0.8),
             "fade_out": mu.get("fade_out", 1.5), "offset": mu.get("offset", 0.0), "swell_db": mu.get("swell_db", 4),
             "swell_at": r3(max(0.0, dur - mu.get("swell_last", 7.0))), "duck_cards_db": mu.get("duck_cards_db", -6)} \
        if mu.get("on", True) else None
    fx.sort(key=lambda x: x["s"]); sfx.sort(key=lambda x: x["t"])
    return {"words": out, "shots": shots, "cards": cards, "fx": fx, "sfx": sfx, "radio": radio, "music": music}
