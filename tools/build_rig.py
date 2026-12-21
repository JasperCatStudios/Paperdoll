#!/usr/bin/env python3
"""
Paperdoll rig builder: turns one character's ComfyUI output into a rig folder that Paperdoll can play.

Two ways in:

  Layers mode (best): the See-through layers (the *_layers.json that "SeeThrough Save PSD" writes, with its PNGs
  beside it) plus the DWPose keypoints JSON ("Save Pose Keypoints"). Hidden areas behind hair and arms are already
  painted in by See-through.

      python build_rig.py --layers output/paperdoll_..._layers.json --pose output/paperdoll_pose_00001.json \
                          --master Elowen-master.png --out Elowen/rig --name Elowen

  Quick mode: only the master picture with its background removed (a transparent PNG) plus the DWPose keypoints.
  Parts are cut straight from the picture, so nothing hidden is painted in; fine for a first test.

      python build_rig.py --cutout Elowen-master-transparent.png --pose output/paperdoll_pose_00001.json \
                          --out Elowen/rig --name Elowen

The rig folder holds one PNG per part, face_mask.png, rig.json and preview.png (the parts put back together, which
should look like the master). Copy the folder into the character's SillyTavern sprite folder as rig/:
data/<user>/characters/<sprite folder>/rig/rig.json

Needs Python 3.9+ with Pillow and NumPy (ComfyUI's own Python has both). Licence: AGPL-3.0, as the rest of Paperdoll.
"""

import argparse
import json
import math
import os
import sys

try:
    import numpy as np
    from PIL import Image
except ImportError:  # pragma: no cover
    sys.exit("build_rig.py needs Pillow and NumPy. Run it with ComfyUI's Python, e.g. python_embeded\\python.exe build_rig.py ...")

RIG_VERSION = 1
OPENPOSE_18 = ['nose', 'neck', 'shoulder_R', 'elbow_R', 'wrist_R', 'shoulder_L', 'elbow_L', 'wrist_L',
               'hip_R', 'knee_R', 'ankle_R', 'hip_L', 'knee_L', 'ankle_L', 'eye_R', 'eye_L', 'ear_R', 'ear_L']
NEEDED = OPENPOSE_18[:14]

# See-through layer names, grouped into Paperdoll parts. Anything not listed goes with the torso.
HAIR_BACK = {'hairb', 'hair_back', 'back_hair', 'backhair'}
HAIR_FRONT = {'hairf', 'hair_front', 'front_hair', 'fronthair'}
HEAD = {'face', 'ears', 'earl', 'earr', 'earwear', 'headwear', 'nose', 'eyewear'}
FACE_FEATURES = {'eyes', 'eyel', 'eyer', 'eyewhite', 'eyewhitel', 'eyewhiter', 'irides', 'iridesl', 'iridesr',
                 'eyelash', 'eyelashl', 'eyelashr', 'eyebrow', 'eyebrowl', 'eyebrowr', 'browl', 'browr', 'mouth'}
ARM_SOURCES = {'topwear', 'handwear', 'handwearl', 'handwearr'}
HANDS = {'handwear', 'handwearl', 'handwearr'}
LEGS = {'legwear', 'footwear'}
TAIL = {'tail'}
WINGS = {'wings'}

DRAW_ORDER = ['wings', 'hair_back', 'tail', 'arm_L_upper', 'arm_L_lower', 'hand_L', 'leg_L', 'leg_R', 'torso',
              'head', 'hair_front', 'arm_R_upper', 'arm_R_lower', 'hand_R']
BONE_OF = {'wings': 'torso', 'hair_back': 'head', 'tail': 'root', 'arm_L_upper': 'upper_arm_L',
           'arm_L_lower': 'forearm_L', 'leg_L': 'thigh_L', 'leg_R': 'thigh_R', 'torso': 'torso',
           'head': 'head', 'hair_front': 'head', 'arm_R_upper': 'upper_arm_R', 'arm_R_lower': 'forearm_R',
           'hand_R': 'hand_R', 'hand_L': 'hand_L'}


def fail(msg):
    sys.exit(f"build_rig: {msg}")


# ---- reading inputs --------------------------------------------------------------------------------------------------

def read_pose(path, size):
    """The 14 body joints from a DWPose / OpenPose keypoints JSON, in pixels of a picture of `size`."""
    with open(path, encoding='utf-8') as f:
        data = json.load(f)
    frame = data[0] if isinstance(data, list) else data
    people = frame.get('people') or []
    if not people:
        fail(f"{path} has no person in it. Check the DWPose preview: is the whole body in the picture?")
    if len(people) > 1:
        print(f"note: {path} has {len(people)} people; using the largest.")
    def spread(p):
        k = p.get('pose_keypoints_2d') or []
        ys = [k[i + 1] for i in range(0, len(k) - 2, 3) if k[i + 2] > 0]
        return (max(ys) - min(ys)) if ys else 0
    person = max(people, key=spread)
    flat = person.get('pose_keypoints_2d') or []
    if len(flat) < 14 * 3:
        fail(f"{path} has too few body keypoints.")
    pts = {}
    cw = float(frame.get('canvas_width') or size[0])
    ch = float(frame.get('canvas_height') or size[1])
    values = [v for i, v in enumerate(flat) if i % 3 != 2]
    normalized = max(values) <= 1.5
    for i, name in enumerate(OPENPOSE_18):
        if i * 3 + 2 >= len(flat):
            break
        x, y, c = flat[i * 3], flat[i * 3 + 1], flat[i * 3 + 2]
        if c <= 0:
            continue
        if normalized:
            pts[name] = [x * size[0], y * size[1]]
        else:
            pts[name] = [x * size[0] / cw, y * size[1] / ch]
    missing = [n for n in NEEDED if n not in pts]
    if missing:
        fail("DWPose did not find " + ", ".join(missing) + ". Every joint must be visible: arms away from the body, "
             "both feet in the picture.")
    return pts


def load_rgba(path):
    return np.asarray(Image.open(path).convert('RGBA'))


def read_layers(info_path, size):
    """See-through layers, moved from its padded square canvas back onto the master's own pixels."""
    with open(info_path, encoding='utf-8') as f:
        info = json.load(f)
    folder = os.path.dirname(os.path.abspath(info_path))
    canvas = int(info.get('width') or info.get('height') or 1280)
    w, h = size
    sz = max(w, h)
    pad_x, pad_y = (sz - w) // 2, (sz - h) // 2
    layers = {}
    for entry in info.get('layers', []):
        name = str(entry.get('name', '')).lower()
        file = os.path.join(folder, entry.get('filename', ''))
        if not os.path.isfile(file):
            print(f"note: layer {name} has no file at {file}; skipped.")
            continue
        img = Image.open(file).convert('RGBA')
        full = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
        full.paste(img, (int(entry.get('left', 0)), int(entry.get('top', 0))))
        if canvas != sz:
            full = full.resize((sz, sz), Image.LANCZOS)
        full = full.crop((pad_x, pad_y, pad_x + w, pad_y + h))
        arr = np.asarray(full).copy()
        if name in layers:  # the same tag twice: put them together
            arr = over(layers[name], arr)
        layers[name] = arr
    if not layers:
        fail(f"{info_path} lists no layers that could be read.")
    return layers


def over(bottom, top):
    """Alpha-composites top over bottom (uint8 RGBA arrays)."""
    b = bottom.astype(np.float32) / 255
    t = top.astype(np.float32) / 255
    a = t[..., 3:4] + b[..., 3:4] * (1 - t[..., 3:4])
    rgb = np.where(a > 0, (t[..., :3] * t[..., 3:4] + b[..., :3] * b[..., 3:4] * (1 - t[..., 3:4])) / np.maximum(a, 1e-6), 0)
    return (np.concatenate([rgb, a], -1) * 255 + 0.5).clip(0, 255).astype(np.uint8)


def stack(arrays, shape):
    out = np.zeros(shape, np.uint8)
    for a in arrays:
        out = over(out, a)
    return out


# ---- geometry --------------------------------------------------------------------------------------------------------

def seg_dist(px, py, a, b):
    """Distance from every pixel to the segment a-b, and where along it (0..1) the nearest point is."""
    ax, ay = a
    bx, by = b
    vx, vy = bx - ax, by - ay
    l2 = vx * vx + vy * vy or 1.0
    t = ((px - ax) * vx + (py - ay) * vy) / l2
    t = np.clip(t, 0, 1)
    dx = px - (ax + t * vx)
    dy = py - (ay + t * vy)
    return np.sqrt(dx * dx + dy * dy), t


def lerp(a, b, t):
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]


def dist(a, b):
    return math.hypot(a[0] - b[0], a[1] - b[1])


def half_widths(alpha, a, b, t, limit):
    """How far the picture reaches on each side of the bone a-b at fraction t, walking out from the bone line."""
    h, w = alpha.shape
    cx, cy = a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t
    L = dist(a, b) or 1.0
    nx, ny = -(b[1] - a[1]) / L, (b[0] - a[0]) / L
    out = []
    for sign in (1, -1):
        reach = 0.0
        gap = 0
        d = 0.0
        while d < limit:
            x, y = int(round(cx + sign * nx * d)), int(round(cy + sign * ny * d))
            if not (0 <= x < w and 0 <= y < h):
                break
            if alpha[y, x]:
                reach = d
                gap = 0
            else:
                gap += 1
                if gap > 2:
                    break
            d += 1.0
        out.append((reach, d >= limit))
    return out


def arm_radius(alpha, s, e, w, upper_len):
    """The arm's half thickness, measured across the upper arm and forearm, plus a margin. A side that runs into the
    body (the walk hits its limit) is ignored, so an arm close to the torso does not take the torso with it."""
    limit = 0.45 * upper_len
    samples = []
    for a, b in ((s, e), (e, w)):
        for t in (0.45, 0.6, 0.75):
            (r1, cap1), (r2, cap2) = half_widths(alpha, a, b, t, limit)
            if cap1 and cap2:
                continue
            if cap1 or cap2:
                samples.append(2 * (r2 if cap1 else r1))
            else:
                samples.append(r1 + r2)
    if not samples:
        return max(12.0, 0.2 * upper_len)
    width = sorted(samples)[len(samples) // 2]
    return float(min(0.3 * upper_len, max(8.0, 0.5 * width * 1.25 + 3)))


def arm_masks(j, side, alpha_any, hand_alpha, other_wrist):
    """Masks for one arm's upper and lower part: the arm's pixels inside a capsule around shoulder-elbow-wrist-hand."""
    s, e, w = j['shoulder_' + side], j['elbow_' + side], j['wrist_' + side]
    upper_len, lower_len = dist(s, e), dist(e, w)
    r = arm_radius(alpha_any, s, e, w, upper_len)
    h, wdt = alpha_any.shape
    py, px = np.mgrid[0:h, 0:wdt].astype(np.float32)
    start = lerp(s, e, 0.16)  # leave the shoulder joint with the torso
    hand_end = lerp(e, w, 1.0 + 0.9 * min(1.0, upper_len / max(lower_len, 1)))
    d_up, _ = seg_dist(px, py, start, e)
    d_low, _ = seg_dist(px, py, e, hand_end)
    inside = (np.minimum(d_up, d_low) <= r) & alpha_any
    # Hands: handwear near this wrist belongs to this arm even outside the capsule.
    if hand_alpha is not None:
        d_this = np.hypot(px - w[0], py - w[1])
        d_other = np.hypot(px - other_wrist[0], py - other_wrist[1])
        inside |= hand_alpha & (d_this < d_other) & (d_this < 1.2 * lower_len)
    lower = inside & (d_low < d_up)
    upper = inside & ~lower
    # The elbow is in both, so a bent arm shows no gap.
    elbow_disc = inside & (np.hypot(px - e[0], py - e[1]) <= r * 0.95)
    return upper | elbow_disc, lower | elbow_disc, inside


def leg_masks(j, alpha):
    h, w = alpha.shape
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    dR = np.minimum(seg_dist(px, py, j['hip_R'], j['knee_R'])[0], seg_dist(px, py, j['knee_R'], j['ankle_R'])[0])
    dL = np.minimum(seg_dist(px, py, j['hip_L'], j['knee_L'])[0], seg_dist(px, py, j['knee_L'], j['ankle_L'])[0])
    return alpha & (dR <= dL), alpha & (dL < dR)


def masked(arr, mask):
    out = arr.copy()
    out[..., 3] = np.where(mask, out[..., 3], 0)
    return out


def bbox(alpha, pad=2):
    ys, xs = np.nonzero(alpha)
    if not len(xs):
        return None
    h, w = alpha.shape
    return (max(0, xs.min() - pad), max(0, ys.min() - pad), min(w, xs.max() + 1 + pad), min(h, ys.max() + 1 + pad))


# ---- building ----------------------------------------------------------------------------------------------------------

def parts_from_layers(layers, j, shape):
    names = set(layers)
    pick = lambda group: [layers[n] for n in sorted(names & group)]
    hair_back = pick(HAIR_BACK)
    hair_front = pick(HAIR_FRONT)
    if not hair_back and not hair_front and 'hair' in layers:
        hair_front = [layers['hair']]
    elif 'hair' in layers:
        hair_back.append(layers['hair'])
    used = HAIR_BACK | HAIR_FRONT | HEAD | FACE_FEATURES | LEGS | TAIL | WINGS | {'hair'}
    torso_layers = [layers[n] for n in sorted(names - used)]
    head = stack(pick(HEAD) + pick(FACE_FEATURES), shape)
    face_skin = stack(pick({'face'}) + pick(FACE_FEATURES), shape)

    torso_all = stack(torso_layers, shape)
    alpha_any = torso_all[..., 3] > 8
    hand_alpha = stack(pick(HANDS), shape)[..., 3] > 8 if names & HANDS else None
    parts = {}
    taken = np.zeros(alpha_any.shape, bool)
    for side in ('R', 'L'):
        other = j['wrist_L' if side == 'R' else 'wrist_R']
        up, low, inside = arm_masks(j, side, alpha_any & ~taken, hand_alpha, other)
        parts[f'arm_{side}_upper'] = masked(torso_all, up)
        parts[f'arm_{side}_lower'] = masked(torso_all, low)
        taken |= inside
    parts['torso'] = masked(torso_all, ~taken | shoulder_caps(j, alpha_any.shape))
    legs = stack(pick(LEGS), shape)
    if legs[..., 3].any():
        near, far = leg_masks(j, legs[..., 3] > 8)
        parts['leg_R'] = masked(legs, near)
        parts['leg_L'] = masked(legs, far)
    parts['head'] = head
    if hair_back:
        parts['hair_back'] = stack(hair_back, shape)
    if hair_front:
        parts['hair_front'] = stack(hair_front, shape)
    for n, group in (('tail', TAIL), ('wings', WINGS)):
        if names & group:
            parts[n] = stack(pick(group), shape)
    return parts, face_skin


def shoulder_caps(j, shape):
    """Small discs at the shoulders the torso keeps, so the arm's root never shows a gap."""
    h, w = shape
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    caps = np.zeros(shape, bool)
    for side in 'RL':
        s, e = j['shoulder_' + side], j['elbow_' + side]
        r = max(10.0, 0.22 * dist(s, e))
        c = lerp(s, e, 0.12)
        caps |= np.hypot(px - c[0], py - c[1]) <= r
    return caps


def tidy_labels(labels):
    """Small islands of a part go to the part they touch most (a fingertip the arm missed joins the hand)."""
    try:
        from scipy import ndimage  # fast when ComfyUI's Python has it
    except ImportError:
        ndimage = None
    h, w = labels.shape
    out = labels.copy()
    for lab in [int(v) for v in np.unique(labels) if v]:
        mask = labels == lab
        if ndimage is not None:
            comp, n = ndimage.label(mask)
        else:
            comp, n = _label(mask)
        if n <= 1:
            continue
        sizes = np.bincount(comp.ravel())
        sizes[0] = 0
        keep = int(sizes.argmax())
        for c in range(1, n + 1):
            if c == keep:
                continue
            piece = comp == c
            ring = np.zeros_like(piece)
            ring[1:, :] |= piece[:-1, :]; ring[:-1, :] |= piece[1:, :]; ring[:, 1:] |= piece[:, :-1]; ring[:, :-1] |= piece[:, 1:]
            ring &= ~piece
            touching = labels[ring]
            touching = touching[(touching != 0) & (touching != lab)]
            if touching.size:
                out[piece] = np.bincount(touching).argmax()
    return out


def _label(mask):
    """4-connected components without SciPy."""
    from collections import deque
    h, w = mask.shape
    comp = np.zeros((h, w), np.int32)
    n = 0
    ys, xs = np.nonzero(mask)
    for y0, x0 in zip(ys.tolist(), xs.tolist()):
        if comp[y0, x0]:
            continue
        n += 1
        comp[y0, x0] = n
        q = deque([(y0, x0)])
        while q:
            y, x = q.popleft()
            for yy, xx in ((y - 1, x), (y + 1, x), (y, x - 1), (y, x + 1)):
                if 0 <= yy < h and 0 <= xx < w and mask[yy, xx] and not comp[yy, xx]:
                    comp[yy, xx] = n
                    q.append((yy, xx))
    return comp, n


LABELS = ['', 'torso', 'head', 'arm_R_upper', 'arm_R_lower', 'arm_L_upper', 'arm_L_lower', 'leg_R', 'leg_L']


def parts_from_cutout(img, j):
    """Quick mode: every part cut from the one transparent picture (the same cut as the animator's Rig a picture).

    Head: everything above the neck line between the shoulders. Arms: a capsule along each arm and on past the hand.
    Legs: everything below the hip line, by nearest leg. Body: the rest. Small islands join the part they touch, the
    head keeps a thin band under the neck and the body a band under the hips, so turns show no gaps.
    """
    alpha = img[..., 3] > 8
    h, w = alpha.shape
    py, px = np.mgrid[0:h, 0:w].astype(np.float32)
    L = {n: i for i, n in enumerate(LABELS)}
    labels = np.zeros((h, w), np.uint8)
    neck, nose = j['neck'], j['nose']
    nn = dist(neck, nose)
    neck_line = neck[1] - 0.12 * nn
    sx0, sx1 = sorted([j['shoulder_R'][0], j['shoulder_L'][0]])
    margin = 0.2 * (sx1 - sx0)
    hips_y = (j['hip_R'][1] + j['hip_L'][1]) / 2
    head = alpha & (py < neck_line) & (px >= sx0 - margin) & (px <= sx1 + margin)
    labels[head] = L['head']
    for side in ('R', 'L'):
        free = alpha & (labels == 0)
        s, e, wr = j['shoulder_' + side], j['elbow_' + side], j['wrist_' + side]
        r = arm_radius(free, s, e, wr, dist(s, e))
        start = lerp(s, e, 0.16)
        hand_end = lerp(e, wr, 1.0 + 0.9 * min(1.0, dist(s, e) / max(dist(e, wr), 1)))
        d_up, _ = seg_dist(px, py, start, e)
        d_low, _ = seg_dist(px, py, e, hand_end)
        inside = free & (np.minimum(d_up, d_low) <= r)
        labels[inside & (d_low < d_up)] = L[f'arm_{side}_lower']
        labels[inside & ~(d_low < d_up)] = L[f'arm_{side}_upper']
    rest = alpha & (labels == 0)
    below = rest & (py > hips_y)
    near, far = leg_masks(j, below)
    labels[near] = L['leg_R']
    labels[far] = L['leg_L']
    labels[alpha & (labels == 0)] = L['torso']
    labels = tidy_labels(labels)
    thigh = dist(j['hip_R'], j['knee_R'])
    neck_band = (py >= neck_line) & (py <= neck[1] + 0.12 * nn) & (px > sx0) & (px < sx1) & (labels == L['torso'])
    hip_band = (py >= hips_y) & (py <= hips_y + 0.12 * thigh) & ((labels == L['leg_R']) | (labels == L['leg_L']))
    parts = {}
    for name in LABELS[1:]:
        m = labels == L[name]
        if name == 'head':
            m = m | neck_band
        if name == 'torso':
            m = m | hip_band
        parts[name] = masked(img, m)
    face = masked(img, (labels == L['head']) & (np.hypot(px - nose[0], py - nose[1]) <= 0.9 * nn))
    return parts, face


def split_hands(parts, j):
    """Each hand becomes a part of its own, turning at the wrist: the lower arm's pixels past the wrist. The hand also
    keeps the end of the forearm, so a turned wrist shows no gap. Returns the hand ends (joints hand_tip_R/L)."""
    tips = {}
    for side in ('R', 'L'):
        low = parts.get(f'arm_{side}_lower')
        if low is None:
            continue
        e, wr = j['elbow_' + side], j['wrist_' + side]
        h, w = low.shape[:2]
        py, px = np.mgrid[0:h, 0:w].astype(np.float32)
        vx, vy = wr[0] - e[0], wr[1] - e[1]
        t = ((px - e[0]) * vx + (py - e[1]) * vy) / ((vx * vx + vy * vy) or 1.0)
        a = low[..., 3] > 8
        hand = a & (t >= 1.0)
        if hand.sum() < 20:
            continue
        parts[f'hand_{side}'] = masked(low, hand | (a & (t >= 0.88)))
        parts[f'arm_{side}_lower'] = masked(low, a & ~hand)
        far = float(t[hand].max()) - 1.0
        if far > 0.05:
            tips[f'hand_tip_{side}'] = (wr[0] + vx * far, wr[1] + vy * far)
    return tips


def guess_facing(j):
    span = abs(j['shoulder_L'][0] - j['shoulder_R'][0]) or 1
    off = (j['nose'][0] - j['neck'][0]) / span
    tilt = (j['neck'][0] - (j['shoulder_L'][0] + j['shoulder_R'][0]) / 2) / span
    if abs(off) < 0.12 and abs(tilt) < 0.12:
        return 'front'
    return 'left' if off < 0 else 'right'


def write_rig(parts, face_skin, j, size, out, name, facing, source):
    os.makedirs(out, exist_ok=True)
    entries = []
    preview = np.zeros((size[1], size[0], 4), np.uint8)
    order = DRAW_ORDER
    if facing == 'front':
        order = [p for p in DRAW_ORDER if p not in ('arm_L_upper', 'arm_L_lower', 'hand_L')]
        i = order.index('arm_R_upper')
        order[i:i] = ['arm_L_upper', 'arm_L_lower', 'hand_L']
    for part in order:
        arr = parts.get(part)
        if arr is None:
            continue
        box = bbox(arr[..., 3] > 0)
        if box is None:
            if part in ('torso', 'head'):
                fail(f"the {part} came out empty. Check the keypoints and the layers.")
            print(f"note: {part} came out empty; left out.")
            continue
        x0, y0, x1, y1 = box
        Image.fromarray(arr[y0:y1, x0:x1]).save(os.path.join(out, f'{part}.png'), optimize=True)
        entries.append({'name': part, 'file': f'{part}.png', 'offset': [int(x0), int(y0)], 'bone': BONE_OF[part]})
        preview = over(preview, arr)

    face = None
    fa = face_skin[..., 3] > 8 if face_skin is not None else None
    fb = bbox(fa, pad=0) if fa is not None else None
    if fb:
        x0, y0, x1, y1 = fb
        grow = 0.08 * max(x1 - x0, y1 - y0)
        x0, y0 = max(0, int(x0 - grow)), max(0, int(y0 - grow))
        x1, y1 = min(size[0], int(x1 + grow)), min(size[1], int(y1 + grow))
        mask = np.zeros((y1 - y0, x1 - x0), np.uint8)
        mask[...] = (face_skin[y0:y1, x0:x1, 3]).astype(np.uint8)
        Image.fromarray(np.dstack([np.full_like(mask, 255)] * 3 + [mask]), 'RGBA').save(os.path.join(out, 'face_mask.png'), optimize=True)
        face = {'box': [x0, y0, x1 - x0, y1 - y0], 'mask': 'face_mask.png'}

    head_alpha = np.zeros((size[1], size[0]), bool)
    for p in ('head', 'hair_front', 'hair_back'):
        if p in parts:
            head_alpha |= parts[p][..., 3] > 8
    anchors = {}
    hb = bbox(head_alpha, pad=0)
    if hb:
        anchors['head_top'] = [round(j['nose'][0], 1), float(hb[1])]

    rig = {
        'paperdoll': RIG_VERSION,
        'name': name,
        'size': list(size),
        'facing': facing,
        'source': source,
        'joints': {k: [round(v[0], 1), round(v[1], 1)] for k, v in j.items() if k in NEEDED or k.startswith('hand_tip_')},
        'anchors': anchors,
        'parts': entries,
    }
    if face:
        rig['face'] = face
    with open(os.path.join(out, 'rig.json'), 'w', encoding='utf-8') as f:
        json.dump(rig, f, indent=2)
    Image.fromarray(preview).save(os.path.join(out, 'preview.png'), optimize=True)
    return rig


def check_pose(j):
    """Warnings for poses that cut badly."""
    notes = []
    for side in 'RL':
        s, e, w = j['shoulder_' + side], j['elbow_' + side], j['wrist_' + side]
        hip = j['hip_' + side]
        gap = abs(w[0] - hip[0])
        if gap < 0.25 * dist(s, e):
            notes.append(f"the {'right' if side == 'R' else 'left'} hand is close to the hip; the arm may take some of the body with it.")
    if j['wrist_R'][1] < j['neck'][1] or j['wrist_L'][1] < j['neck'][1]:
        notes.append("a hand is above the neck; the standard pose keeps both arms down and a little away from the body.")
    return notes


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--pose', required=True, help='DWPose keypoints JSON (Save Pose Keypoints)')
    ap.add_argument('--layers', help='See-through *_layers.json (layers mode)')
    ap.add_argument('--master', help='the master picture (layers mode: gives the size)')
    ap.add_argument('--cutout', help='the master with its background removed, a transparent PNG (quick mode)')
    ap.add_argument('--out', required=True, help='rig folder to write, e.g. Elowen/rig')
    ap.add_argument('--name', default='', help="the character's name, for the status line")
    ap.add_argument('--facing', default='auto', choices=['auto', 'right', 'left', 'front'], help='which way the master faces; auto works it out from the joints')
    ap.add_argument('--hair-front', help='optional: a transparent picture of the hair that falls in front, same size as the master')
    ap.add_argument('--hair-back', help='optional: a transparent picture of the hair behind the head and body, same size as the master')
    ap.add_argument('--size', help='master size WxH when --master is not given, e.g. 832x1216')
    ap.add_argument('--no-hands', action='store_true', help='keep each hand on its forearm (no wrist turn, no hand shapes)')
    args = ap.parse_args(argv)

    if bool(args.layers) == bool(args.cutout):
        fail('give either --layers (See-through) or --cutout (quick mode), not both.')

    if args.cutout:
        img = load_rgba(args.cutout)
        if not (img[..., 3] < 250).any():
            fail(f"{args.cutout} has no transparency. Remove the background first (the workflow's Remove Background node).")
        size = (img.shape[1], img.shape[0])
        j = read_pose(args.pose, size)
        parts, face = parts_from_cutout(img, j)
        source = 'cutout'
    else:
        if args.master:
            with Image.open(args.master) as m:
                size = m.size
        elif args.size:
            size = tuple(int(v) for v in args.size.lower().split('x'))
        else:
            fail('layers mode needs --master (or --size) for the picture size.')
        j = read_pose(args.pose, size)
        layers = read_layers(args.layers, size)
        parts, face = parts_from_layers(layers, j, (size[1], size[0], 4))
        source = 'see-through'

    for part, path in (('hair_front', args.hair_front), ('hair_back', args.hair_back)):
        if not path:
            continue
        hair = load_rgba(path)
        if (hair.shape[1], hair.shape[0]) != tuple(size):
            fail(f"{path} is {hair.shape[1]} x {hair.shape[0]}; the hair picture must be the size of the master ({size[0]} x {size[1]}).")
        parts[part] = hair
    if not args.no_hands:
        j.update(split_hands(parts, j))
    j['hips'] = lerp(j['hip_R'], j['hip_L'], 0.5)
    facing = guess_facing(j) if args.facing == 'auto' else args.facing
    rig = write_rig(parts, face, j, size, args.out, args.name, facing, source)
    print(f"Wrote {len(rig['parts'])} parts to {args.out} (facing {facing}): " + ', '.join(p['name'] for p in rig['parts']))
    print('Face overlay: ' + ('yes' if rig.get('face') else 'no (no face layer found)'))
    for n in check_pose(j):
        print('check: ' + n)
    print('Open preview.png: it should look like the master picture.')


if __name__ == '__main__':
    main()
