"""YouTube thumbnails for the sermon: the preacher's best frames with the theme written big on the left.
Style rules and the channels they come from: tools/thumb-style.md.

  py tools\\thumb.py [--kit <kit folder>] [--n 4] [--text "Discernir o *corpo* do Senhor"]

Reads <kit>\\work\\session.json, suggest.json (sermon range + meta) and culto.signals.json (faces, loudness) and writes
N photos of the preacher, each in all 3 designs (the review screen picks the photo and the design separately):
  <kit>\\work\\thumbs\\thumb-<photo>-<design>.jpg    1280x720 JPG, under 2 MB (YouTube's limit)
  <kit>\\work\\thumbs\\thumbs.json                   {"items":[{"file","t","text","accent","shot","style"}], "text", "styles"}
  <kit>\\work\\thumbs\\thumbs-sheet.jpg              contact sheet: a row per photo, a column per design
Text = --text, else meta.thumb_text, else meta.tema; kept to 2-5 words, 1-4 lines, as big as fits. Mark the accent
word with *stars*, otherwise the last content word is accented. The 3 thumbs are 3 proven layouts (classico: dark
photo, white caps, yellow accent word; serifa: accent word in bold italic serif; painel: flat yellow panel with dark
caps, photo right); thumbs.json accent is "" for the panel (one colour). Frames: the sermon is split into N parts; in
each part the loud moments with one big face are grabbed with ffmpeg (short bursts) and scored with OpenCV (face size,
sharpness, expression = mouth width, facing the camera, little slide text around the head); the stage behind him is
dimmed and greyed with a soft vignette (no cut-out, no halo). Takes ~12 s.
"""
import sys as _s; _s.stdout.reconfigure(errors="replace")
import argparse, json, os, re, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
from itertools import combinations
from pathlib import Path
import numpy as np

os.environ.setdefault("OPENCV_LOG_LEVEL", "ERROR")
import cv2
from PIL import Image, ImageDraw, ImageEnhance, ImageFilter, ImageFont

TOOLKIT = Path(__file__).resolve().parent.parent
W, H = 1280, 720
MARGIN = 72
ACCENT = (245, 197, 66)
STOP = set("o a os as um uma uns umas de do da dos das d e em no na nos nas num numa que se ao aos à às por pelo pela "
           "pelos pelas para pra com como mas ou eu tu ele ela nós vós eles elas seu sua seus suas meu minha teu tua "
           "nosso nossa lhe me te é foi ser quando onde quem qual sem isso isto este esta esse essa mais muito já "
           "está são tem ter todo toda todos todas você vocês".split())


def hms(t):
    t = int(t)
    return f"{t // 3600}:{t % 3600 // 60:02d}:{t % 60:02d}"


def asset(kit, rel):
    """Kit copy first, then the toolkit's own assets (the test kit may not carry every font)."""
    for base in (kit, TOOLKIT):
        p = base / rel
        if p.exists():
            return p
    return None


def font(kit, names, size):
    for n in names:
        p = asset(kit, f"assets/fonts/{n}")
        if p:
            return ImageFont.truetype(str(p), size)
    return ImageFont.load_default(size)


# ---------------------------------------------------------------- text

def short_text(text):
    """2-5 words. Longer: the strongest phrase between punctuation, else the first words without a dangling stopword."""
    text = re.sub(r"\s+", " ", text.strip())
    words = text.split()
    if len(words) <= 5:
        return text
    plain = lambda w: w.strip("*").lower().strip(".,;:!?\"'")
    weight = lambda ws: sum(len(plain(w)) for w in ws if plain(w) not in STOP)
    phrases = [p.split() for p in re.split(r"[:;,.!?|\-–—()]+", text) if p.strip()]
    good = [p for p in phrases if 2 <= len(p) <= 5]
    if good:
        return " ".join(max(good, key=weight))
    ws = words[:5]
    while len(ws) > 2 and plain(ws[-1]) in STOP:
        ws.pop()
    return " ".join(ws)


def key_words(words):
    """Indexes of words worth accenting: starred words; else the last content word (pt titles land on it:
    "do SENHOR", "parece CALADO"), then the first, then the rest longest first."""
    star = [i for i, w in enumerate(words) if w.startswith("*")]
    if star:
        return star
    content = [i for i, w in enumerate(words) if w.lower().strip(".,;:!?") not in STOP] or list(range(len(words)))
    rest = sorted(content[1:-1], key=lambda i: -len(words[i]))
    return list(dict.fromkeys([content[-1], content[0]] + rest))


def layout(words, wid100, space100, max_w, max_h, max_size=190):
    """Best balanced split into 1-4 lines and the biggest size that fits. wid100[i] = word i's width at size 100.
    Returns (lines as lists of indexes, size). Big type wins: the title is the only text that reads at 320 px."""
    n = len(words)
    splits = []
    for cuts in range(min(n, 4)):                                    # 0-3 line breaks
        for at in combinations(range(1, n), cuts):
            edges = (0,) + at + (n,)
            splits.append([list(range(edges[k], edges[k + 1])) for k in range(len(edges) - 1)])
    best = None
    for lines in splits:
        if len(lines) == 1 and n > 2:
            continue
        wid = [sum(wid100[i] for i in ln) + space100 * (len(ln) - 1) for ln in lines]
        size = min(max_w * 100 / max(wid), max_h * 100 / (len(lines) * 100 * 0.98), max_size)
        bal = min(wid) / max(wid)
        last = [words[ln[-1]].lower() in STOP for ln in lines[:-1]]      # "DISCERNIR O" reads badly
        score = size * (0.85 + 0.15 * bal) * (0.8 if any(last) else 1) * {3: 0.97, 4: 0.92}.get(len(lines), 1)
        if not best or score > best[0]:
            best = (score, lines, int(size))
    return best[1], best[2]


# ---------------------------------------------------------------- frames

def burst(src, t, n=5, fps=5):
    """n full-size BGR frames from t, 1/fps apart."""
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.2f}", "-i", src, "-frames:v", str(n), "-vf",
                          f"fps={fps},scale={W}:{H}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"],
                         capture_output=True).stdout
    k = len(raw) // (W * H * 3)
    return [(t + i / fps, np.frombuffer(raw[i * W * H * 3:(i + 1) * W * H * 3], np.uint8).reshape(H, W, 3))
            for i in range(k)]


def crop_box(fx, fy, fh):
    """Crop (x, y, w) in source px that puts the face on the right third with a modest zoom."""
    z = min(1.9, max(1.3, 0.25 * H / max(fh, 1)))
    cw, ch = W / z, H / z
    x = min(max(fx - 0.70 * cw, 0), W - cw)
    y = min(max(fy - 0.36 * ch, 0), H - ch)
    return x, y, cw, ch


class Scorer:
    def __init__(self, kit):
        self.det = cv2.FaceDetectorYN.create(str(asset(kit, "assets/models/face_detection_yunet_2023mar.onnx")),
                                             "", (W, H), 0.6)
        self.k = cv2.getStructuringElement(cv2.MORPH_RECT, (25, 25))

    def detect(self, img):
        """Find faces at half size (4x faster), then re-detect the biggest at full size for precise landmarks."""
        self.det.setInputSize((W // 2, H // 2))
        _, f = self.det.detect(cv2.resize(img, (W // 2, H // 2), interpolation=cv2.INTER_AREA))
        if f is None or not len(f):
            return None
        f = sorted(f, key=lambda r: -r[2] * r[3])
        x, y, w, h = (v * 2 for v in f[0][:4])
        x0, y0 = int(max(x - 1.5 * w, 0)), int(max(y - 1.5 * h, 0))
        x1, y1 = int(min(x + 2.5 * w, W)), int(min(y + 2.5 * h, H))
        self.det.setInputSize((x1 - x0, y1 - y0))
        _, g = self.det.detect(np.ascontiguousarray(img[y0:y1, x0:x1]))
        if g is None or not len(g):
            return None
        g = sorted(g, key=lambda r: -r[2] * r[3])[0].copy()
        g[[0, 4, 6, 8, 10, 12]] += x0                                # box corner + 5 landmarks (w, h stay)
        g[[1, 5, 7, 9, 11, 13]] += y0
        others = [r * np.r_[[2] * 14, 1] for r in f[1:]]
        return [g] + others

    def __call__(self, img):
        f = self.detect(img)
        if not f:
            return None
        x, y, w, h, conf = f[0][0], f[0][1], f[0][2], f[0][3], f[0][14]
        reye, leye, nose = f[0][4:6], f[0][6:8], f[0][8:10]
        yaw = (nose[0] - (reye[0] + leye[0]) / 2) / max(abs(leye[0] - reye[0]), 1)   # 0 = facing the camera, <0 = turned toward the title
        if len(f) > 1 and f[1][3] > 0.6 * h:                       # two people on screen: not a sermon thumbnail
            return None
        g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
        x0, y0, x1, y1 = int(max(x, 0)), int(max(y, 0)), int(min(x + w, W)), int(min(y + h, H))
        face = g[y0:y1, x0:x1]
        if face.size < 400:
            return None
        sharp = cv2.Laplacian(cv2.resize(face, (96, 96)), cv2.CV_64F).var()
        fx, fy = x + w / 2, y + h / 2
        cx, cy, cw, ch = crop_box(fx, fy, h)
        # slide text around the head (thin bright strokes): the less of it, the cleaner the thumbnail
        hsv = cv2.cvtColor(img, cv2.COLOR_BGR2HSV)
        txt = (cv2.morphologyEx(g, cv2.MORPH_TOPHAT, self.k) > 45) & (g > 120) & (hsv[..., 1] < 70)
        zone = np.zeros((H, W), bool)
        box = lambda x0, y0, x1, y1: (slice(int(max(y0, 0)), int(max(y1, 0))), slice(int(max(x0, 0)), int(max(x1, 0))))
        zone[box(max(x - 2.5 * w, cx), max(y - 1.6 * h, cy), min(x + 3.5 * w, cx + cw), min(y + 2.2 * h, cy + ch))] = True
        zone[box(x - 0.15 * w, y - 0.25 * h, x + 1.15 * w, y + 1.1 * h)] = False
        zone[box(x - 0.3 * w, y + 1.1 * h, x + 1.3 * w, H)] = False
        clutter = txt[zone].mean() if zone.any() else 0
        # gesturing hands: sharpness around the body, slide text masked out (it is sharp whatever he does)
        tb = box(x - 1.6 * w, y - 0.2 * h, x + 2.6 * w, min(y + 2.8 * h, H))
        lap = np.abs(cv2.Laplacian(g, cv2.CV_32F))[tb]
        keep = ~cv2.dilate(txt.astype(np.uint8), np.ones((9, 9), np.uint8)).astype(bool)[tb]
        moving = float((lap[keep] ** 2).mean()) if keep.any() else 1.0
        off = max(0, 0.70 * cw - (fx - cx)) / cw                    # face pushed left of its spot by the frame edge
        # expression: mouth width over eye distance grows with a smile or open-mouthed preaching
        rmo, lmo = f[0][10:12], f[0][12:14]
        mouth = float(np.hypot(*(lmo - rmo)) / max(np.hypot(*(leye - reye)), 1))
        return dict(fx=fx, fy=fy, fh=h, fw=w, conf=float(conf), sharp=float(sharp), body=float(moving),
                    yaw=float(yaw), clutter=float(clutter), off=float(off), mouth=mouth)


def score(c, fh_med, sharp_med, body_med, mouth_med):
    """Absolute terms (not z-scores), so tiny differences between near-identical frames don't decide."""
    return (5 * (c["fh"] / fh_med - 1)                      # 10 % bigger face = +0.5
            + 8 * (c["mouth"] / mouth_med - 1)               # smiling / speaking beats a closed, flat face
            + 1.0 * np.log(c["sharp"] / sharp_med)           # motion blur hurts: on the face...
            + 0.8 * np.log(c["body"] / body_med)             # ...and on gesturing hands
            - 12 * c["clutter"]                              # slide text around the head
            - 3 * abs(c["yaw"]) - 1.5 * max(0, c["yaw"])     # facing the camera, or turned toward the title
            + 20 * (c["conf"] - 0.92)
            + 0.04 * c["level"]                              # loud = expressive
            - 6 * c["off"])


def pick_frames(src, sermon, cuts, sig, n, kit):
    a, b = sermon
    a, b = a + 0.04 * (b - a), b - 0.03 * (b - a)                   # skip the walk-up and the closing prayer
    incut = lambda t: any(c["from"] - 2 <= t <= c["to"] + 2 for c in cuts)
    segs = sig.get("segments", [])

    def level(t):
        for s in segs:
            if s["start"] <= t <= s["end"]:
                return s["level_db"]
        return -20.0

    faces = [f for f in sig.get("faces", []) if f[1] == 1 and f[2] is not None and a <= f[0] <= b and not incut(f[0])]
    if not faces:                                                    # no signals: sample evenly
        faces = [[t, 1, 0.5, 0.12] for t in np.linspace(a, b, 12 * n)]
    scorer, picks = Scorer(kit), []
    for k in range(n):
        lo, hi = a + k * (b - a) / n, a + (k + 1) * (b - a) / n
        part = [f for f in faces if lo <= f[0] < hi]
        part.sort(key=lambda f: -(level(f[0]) / 6 + f[3] * 40 - abs(f[2] - 0.52) * 3))
        times = []
        for f in part:
            if all(abs(f[0] - t) >= 20 for t in times):
                times.append(f[0])
            if len(times) == 10:
                break
        cands = []
        with ThreadPoolExecutor(4) as ex:                            # ffmpeg seeks in parallel
            bursts = list(ex.map(lambda t: burst(src, t), times))
        for t, frames in zip(times, bursts):
            for tt, img in frames:
                s = scorer(img)
                if s:
                    s.update(t=round(tt, 2), img=img, level=level(t))
                    cands.append(s)
        if not cands:
            continue
        for c in cands:
            c["score"] = score(c, *(np.median([d[k] for d in cands]) for k in ("fh", "sharp", "body", "mouth")))
        picks.append(max(cands, key=lambda c: c["score"]))
    return picks


# ---------------------------------------------------------------- render
# Three layouts proven on the big church channels (see tools/thumb-style.md):
#   classico  dark graded stage photo, white caps, one yellow word        (Jakes, Furtick, ADVEC)
#   serifa    same photo, the accent word in a bold italic serif          (Gateway, Transformation Church)
#   painel    flat yellow panel left with dark caps, photo right          (Hillsong, Hillsong São Paulo, VOUS)
LAYOUTS = ["classico", "serifa", "painel"]
INK = (18, 18, 20)
CREAM = (246, 232, 204)


def calm_stage(img, s):
    """Quiet the stage around the preacher without cutting him out (cut-outs of a dark suit on a dark stage
    fail): a wide soft vignette centred on his body, colour and highlights pulled down with distance, so the
    LED wall / slide art goes grey and dim while he keeps his colour. No visible edge, no halo."""
    h, w = img.shape[:2]
    ys, xs = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = s["fx"], s["fy"] + 1.3 * s["fh"]
    d = np.sqrt(((xs - cx) / (2.0 * s["fw"])) ** 2 + ((ys - cy) / (3.2 * s["fh"])) ** 2)
    sm = lambda e0, e1: (lambda t: t * t * (3 - 2 * t))(np.clip((d - e0) / (e1 - e0), 0, 1))
    far = sm(0.55, 1.5)[..., None]
    f = img.astype(np.float32)
    grey = f.mean(axis=2, keepdims=True)
    f = f * (1 - 0.7 * far) + grey * 0.7 * far                       # colour fades away from him
    ycc = cv2.cvtColor(img, cv2.COLOR_BGR2YCrCb).astype(np.float32)
    skin = ((ycc[..., 1] > 135) & (ycc[..., 1] < 180) & (ycc[..., 2] > 80) & (ycc[..., 2] < 130)).astype(np.float32)
    skin = cv2.GaussianBlur(skin, (0, 0), 4)[..., None]
    hl = np.maximum(0.6, far) * (1 - skin)                           # bright slides / book lose their punch,
    f = f - np.maximum(f - 90, 0) * 0.75 * hl                        # even right behind him; his face and hands don't
    f = f * (1 - 0.45 * sm(0.8, 2.6)[..., None])                     # and the edges go dark
    soft = cv2.GaussianBlur(f, (0, 0), 3)                            # a touch of depth: the stage slightly soft
    f = f * (1 - far) + soft * far
    return f.clip(0, 255).astype(np.uint8)


def photo_for(s, out_w, face_x):
    """The frame cropped to out_w x H with the face at face_x (0..1 of out_w), face ~24 % of the height,
    graded, with the stage behind the preacher darkened and desaturated."""
    z = min(2.0, max(1.3, 0.24 * H / max(s["fh"], 1)))
    ch = H / z
    cw = ch * out_w / H
    if cw > W:
        cw, ch = W, W * H / out_w
    x = min(max(s["fx"] - face_x * cw, 0), W - cw)
    y = min(max(s["fy"] - 0.36 * ch, 0), H - ch)
    rgb = Image.fromarray(cv2.cvtColor(calm_stage(s["img"], s), cv2.COLOR_BGR2RGB))
    photo = rgb.crop((round(x), round(y), round(x + cw), round(y + ch))).resize((out_w, H), Image.LANCZOS)
    photo = photo.filter(ImageFilter.UnsharpMask(radius=2, percent=60, threshold=2))
    return ImageEnhance.Color(ImageEnhance.Contrast(photo).enhance(1.08)).enhance(1.05)


def shade_left(photo, until=0.66, strength=0.9):
    """Smooth dark gradient from the left edge (title side) plus a soft floor for the footer."""
    w = photo.width
    xs = np.linspace(0, 1, w)
    ramp = np.clip((until - xs) / 0.38, 0, 1)
    ramp = ramp * ramp * (3 - 2 * ramp)
    bm = Image.fromarray(np.tile((np.clip(ramp * 1.4, 0, 1) * 255).astype(np.uint8), (H, 1)))
    photo = Image.composite(photo.filter(ImageFilter.GaussianBlur(10)), photo, bm)   # slide text behind the title: gone
    ys = np.linspace(0, 1, H)[:, None]
    dark = np.maximum(np.tile(strength * ramp, (H, 1)),
                      0.5 * np.clip((ys - 0.8) / 0.2, 0, 1) ** 1.5 * np.clip(1 - xs / 0.8, 0, 1))
    arr = np.asarray(photo).astype(np.float32) * (1 - dark[..., None]) + np.array([10, 10, 13]) * dark[..., None]
    return Image.fromarray(arr.clip(0, 255).astype(np.uint8))


def draw_title(kit, im, words, accent, x0, box_w, box_h, y_mid, color, accent_color, serif=False):
    """Title in Anton caps; the accent word in accent_color, or (serif) in a bold italic serif, title case.
    Returns the y of the bottom of the block."""
    d = ImageDraw.Draw(im)
    apath = str(asset(kit, "assets/fonts/Anton-Regular.ttf") or asset(kit, "assets/fonts/Poppins-ExtraBold.ttf"))
    spath = asset(kit, "assets/fonts/PlayfairDisplay-Italic-VF.ttf")
    serif = serif and spath is not None and accent is not None
    up = [w.strip("*").upper() for w in words]

    def fonts(size):
        fa = ImageFont.truetype(apath, size)
        fs = None
        if serif:
            capa = fa.getbbox("H")[3] - fa.getbbox("H")[1]
            fs = ImageFont.truetype(str(spath), 100)
            fs.set_variation_by_name("Black Italic")
            caps = fs.getbbox("H")[3] - fs.getbbox("H")[1]
            fs = ImageFont.truetype(str(spath), max(8, round(100 * capa * 1.12 / caps)))
            fs.set_variation_by_name("Black Italic")
        return fa, fs

    disp = list(up)
    if serif:
        disp[accent] = words[accent].strip("*").capitalize()
    fa100, fs100 = fonts(100)
    pad = 0.25 * fa100.getlength(" ")                                # italic word: a little air either side
    wid = [fs100.getlength(t) + 2 * pad if serif and i == accent else fa100.getlength(t) for i, t in enumerate(disp)]
    lines, size = layout(up, wid, fa100.getlength(" "), box_w, box_h)
    fa, fs = fonts(size)
    cap = fa.getbbox("H")[3] - fa.getbbox("H")[1]
    lead = int(cap * 1.24)
    block = cap + lead * (len(lines) - 1)
    base = y_mid - block // 2 + cap
    space = fa.getlength(" ")
    for ln in lines:
        x = x0
        for i in ln:
            f = fs if serif and i == accent else fa
            col = accent_color if i == accent else color
            if f is fs and i != ln[0]:
                x += space * 0.25
            d.text((x, base), disp[i], font=f, fill=col, anchor="ls")
            x += f.getlength(disp[i]) + space * (1.25 if f is fs else 1)
        base += lead
    return base - lead + int(0.2 * cap)                              # under the descenders (Ç, Q)


def tracked(d, xy, text, fnt, fill, track=0.12):
    x, y = xy
    for ch in text:
        d.text((x, y), ch, font=fnt, fill=fill, anchor="ls")
        x += fnt.getlength(ch) + track * fnt.size


def logo_img(kit, lh):
    p = asset(kit, "assets/logo-ide.png")
    if not p:
        return None
    logo = Image.open(p).convert("RGBA")
    logo = logo.crop(logo.getchannel("A").getbbox())
    return logo.resize((round(logo.width * lh / logo.height), lh), Image.LANCZOS)


def byline(kit, im, x, y, pregador, color, logo=True):
    """Logo + preacher's name in small tracked caps, one quiet line under the title (centre line at y)."""
    d = ImageDraw.Draw(im)
    lg = logo_img(kit, 44) if logo else None
    if lg:
        im.paste(lg, (x, y - lg.height // 2), lg)
        x += lg.width + 16
    if pregador:
        fn = font(kit, ["Poppins-SemiBold.ttf", "Montserrat-VF.ttf"], 26)
        bb = fn.getbbox("H")
        tracked(d, (x, y + (bb[3] - bb[1]) // 2), pregador.upper(), fn, color)


def render(kit, s, words, accent, pregador, style):
    if style == "painel":
        pw = int(0.44 * W)
        im = Image.new("RGB", (W, H), ACCENT)
        im.paste(photo_for(s, W - pw, 0.50), (pw, 0))
        x = MARGIN - 16
        bottom = draw_title(kit, im, words, None, x, pw - 2 * x, H - 2 * MARGIN - 120, H // 2 - 30, INK, INK)
        byline(kit, im, x + 2, bottom + 44, pregador, INK, logo=False)
        lg = logo_img(kit, 44)                                         # gold logo vanishes on yellow: photo corner
        if lg:
            im.paste(lg, (W - lg.width - 34, H - lg.height - 30), lg)
        return im
    im = shade_left(photo_for(s, W, 0.72))
    serif = style == "serifa"
    bottom = draw_title(kit, im, words, accent, MARGIN, 0.52 * W - MARGIN, H - 2 * MARGIN - 130, H // 2 - 30,
                        (255, 255, 255), CREAM if serif else ACCENT, serif=serif)
    byline(kit, im, MARGIN, bottom + 48, pregador, (228, 228, 228))
    return im


def save_jpg(im, path):
    for q in (92, 88, 84, 78, 70):
        im.save(path, "JPEG", quality=q, optimize=True, progressive=True)
        if path.stat().st_size < 2_000_000:
            return


def sheet(rows, path):
    """One row per photo, one column per design (480 px wide: about the size the YouTube home page shows)."""
    size, pad = (480, 270), 16
    cols = max(len(r) for r in rows)
    sh = Image.new("RGB", (pad + cols * (size[0] + pad), pad + len(rows) * (size[1] + pad)), (24, 24, 28))
    for j, row in enumerate(rows):
        for i, im in enumerate(row):
            sh.paste(im.resize(size, Image.LANCZOS), (pad + i * (size[0] + pad), pad + j * (size[1] + pad)))
    sh.save(path, "JPEG", quality=88)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--kit", default=str(TOOLKIT))
    ap.add_argument("--n", type=int, default=4, help="photos of the preacher (each one in every design)")
    ap.add_argument("--text")
    a = ap.parse_args()
    kit = Path(a.kit).resolve()
    work = kit / "work"
    rd = lambda n: json.loads((work / n).read_text(encoding="utf-8")) if (work / n).exists() else {}
    session, suggest, sig = rd("session.json"), rd("suggest.json"), rd("culto.signals.json")
    src = session.get("source")
    if not src or not Path(src).exists():
        sys.exit(f"source video not found: {src}")
    meta = suggest.get("meta", {})
    sermon = suggest.get("sermon") or {"from": session.get("from", 0), "to": session.get("to")}
    if sermon.get("to") is None:
        dur = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", src],
                             capture_output=True, text=True).stdout
        sermon["to"] = float(dur or 0)
    text = short_text(a.text or meta.get("thumb_text") or meta.get("tema") or "")
    if not text:
        sys.exit("no text: pass --text or set meta.tema in suggest.json")
    words = text.split()
    keys = key_words(words)
    cuts = [c for c in suggest.get("cuts", []) if c.get("on", True)]

    picks = pick_frames(src, (float(sermon["from"]), float(sermon["to"])), cuts, sig, a.n, kit)
    if not picks:
        sys.exit("no usable frame with a face in the sermon")
    out = work / "thumbs"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("thumb-*.jpg"):                              # last run's files (names and count change)
        old.unlink()
    # every photo in every design: the editor picks the shot of the preacher and the look separately
    items, rows = [], []
    clean = " ".join(w.strip("*") for w in words)
    for i, s in enumerate(picks):
        row = []
        for style in LAYOUTS:
            im = render(kit, s, words, keys[0], meta.get("pregador", ""), style)
            accent = "" if style == "painel" else words[keys[0]].strip("*")  # the panel is one colour
            name = f"thumb-{i + 1}-{style}.jpg"
            save_jpg(im, out / name)
            row.append(im)
            items.append({"file": name, "t": s["t"], "text": clean, "accent": accent, "shot": i + 1, "style": style})
        rows.append(row)
        print(f"photo {i + 1}  {hms(s['t'])}  face {int(s['fh'])}px  mouth {s['mouth']:.2f}  x{len(LAYOUTS)} designs",
              flush=True)
    (out / "thumbs.json").write_text(json.dumps({"items": items, "text": clean, "styles": LAYOUTS}, ensure_ascii=False,
                                                indent=1), encoding="utf-8")
    sheet(rows, out / "thumbs-sheet.jpg")


if __name__ == "__main__":
    main()
