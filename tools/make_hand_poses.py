#!/usr/bin/env python3
"""
Adds open hands to the two Paperdoll pose files, drawn the way OpenPose / DWPose draw hand keypoints, so an OpenPose
ControlNet that knows hands (xinsir's SDXL OpenPose does) also guides the fingers:

    workflow/poses/paperdoll-pose-front-hands-832x1216.png
    workflow/poses/paperdoll-pose-three-quarter-right-hands-832x1216.png

The hands hang relaxed and open, palms forward, thumbs out, fingers slightly apart: the hands the master picture
wants for cutting. The 21 points per hand go into paperdoll-pose-keypoints.json under "hands".

    python tools/make_hand_poses.py
"""
import colorsys
import json
import math
import os

from PIL import Image, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
POSES = os.path.join(ROOT, 'workflow', 'poses')
FILES = {'front': 'paperdoll-pose-front', 'three-quarter-right': 'paperdoll-pose-three-quarter-right'}
EDGES = [(0, 1), (1, 2), (2, 3), (3, 4), (0, 5), (5, 6), (6, 7), (7, 8), (0, 9), (9, 10), (10, 11), (11, 12),
         (0, 13), (13, 14), (14, 15), (15, 16), (0, 17), (17, 18), (18, 19), (19, 20)]


def hand(elbow, wrist, neck, scale):
    """The 21 OpenPose hand points of a relaxed open hand hanging from the wrist, palm forward, thumb out."""
    dx, dy = wrist[0] - elbow[0], wrist[1] - elbow[1]
    n = math.hypot(dx, dy)
    d = (dx / n, dy / n)
    out = (d[1], -d[0]) if (wrist[0] - neck[0]) * d[1] > 0 else (-d[1], d[0])  # sideways, away from the body
    if (out[0] > 0) != (wrist[0] > neck[0]):
        out = (-out[0], -out[1])
    L = n * scale  # wrist to the middle fingertip

    def at(a, s):  # a along the hand, s sideways (out is +)
        return (wrist[0] + (d[0] * a + out[0] * s) * L, wrist[1] + (d[1] * a + out[1] * s) * L)

    pts = [at(0, 0)]
    pts += [at(0.10, 0.12), at(0.22, 0.24), at(0.33, 0.31), at(0.43, 0.35)]  # thumb
    for side, length, spread in ((0.14, 0.95, 0.06), (0.04, 1.0, 0.02), (-0.06, 0.96, -0.02), (-0.15, 0.86, -0.06)):
        knuckle = 0.45
        seg = (length - knuckle) / 3
        pts += [at(knuckle, side)] + [at(knuckle + seg * k, side + spread * k / 3) for k in (1, 2, 3)]
    return pts


def draw(img, pts):
    g = ImageDraw.Draw(img)
    for i, (a, b) in enumerate(EDGES):
        r, gg, bb = colorsys.hsv_to_rgb(i / len(EDGES), 1.0, 1.0)
        g.line([pts[a], pts[b]], fill=(int(r * 255), int(gg * 255), int(bb * 255)), width=2)
    for x, y in pts:
        g.ellipse([x - 4, y - 4, x + 4, y + 4], fill=(0, 0, 255))


def main():
    path = os.path.join(POSES, 'paperdoll-pose-keypoints.json')
    with open(path, encoding='utf-8') as f:
        kp = json.load(f)
    kp['hands'] = {}
    for view, stem in FILES.items():
        j = kp[view]
        img = Image.open(os.path.join(POSES, f'{stem}-832x1216.png')).convert('RGB')
        kp['hands'][view] = {}
        for side in ('R', 'L'):
            pts = hand(j[f'elbow_{side}'], j[f'wrist_{side}'], j['neck'], 0.62)
            draw(img, pts)
            kp['hands'][view][f'hand_{side}'] = [[round(x, 1), round(y, 1)] for x, y in pts]
        out = os.path.join(POSES, f'{stem}-hands-832x1216.png')
        img.save(out, optimize=True)
        print('wrote', os.path.relpath(out, ROOT))
    # Keep the file's own layout: replace or add only the "hands" block at its end.
    with open(path, encoding='utf-8') as f:
        text = f.read()
    cut = text.find(',\n  "hands": {')
    body = (text[:cut] if cut >= 0 else text.rstrip()[:-1].rstrip())
    rows = []
    for vi, (view, hands) in enumerate(kp['hands'].items()):
        rows.append(f'    "{view}": {{')
        for hi, (name, pts) in enumerate(hands.items()):
            rows.append(f'      "{name}": {json.dumps(pts)}' + (',' if hi < len(hands) - 1 else ''))
        rows.append('    }' + (',' if vi < len(kp['hands']) - 1 else ''))
    with open(path, 'w', encoding='utf-8') as f:
        f.write(body + ',\n  "hands": {\n' + '\n'.join(rows) + '\n  }\n}\n')


if __name__ == '__main__':
    main()
