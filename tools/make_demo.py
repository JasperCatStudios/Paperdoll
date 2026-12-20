#!/usr/bin/env python3
"""
Makes Paperdoll's demo character "Pip" from plain shapes, laid out the way See-through and DWPose write their output,
then builds its rig with build_rig.py. The demo lets the player be tried (Settings > Paperdoll > Show the demo) and
tested without any AI step.

    python tools/make_demo.py            # writes demo/source/ and demo/rig/, plus demo/expressions/

Pip stands in the standard pose (workflow/poses/paperdoll-pose-keypoints.json, three-quarter-right).
"""

import json
import os
import subprocess
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
W, H = 832, 1216
CANVAS = 1280  # See-through pads the picture to a square and works at 1280

with open(os.path.join(ROOT, 'workflow', 'poses', 'paperdoll-pose-keypoints.json'), encoding='utf-8') as f:
    J = json.load(f)['three-quarter-right']

SKIN = (247, 214, 190, 255)
HAIR = (92, 64, 140, 255)
HAIR_DARK = (70, 46, 110, 255)
TOP = (82, 160, 150, 255)
TOP_DARK = (60, 128, 120, 255)
SKIRT = (240, 190, 80, 255)
LEGS = (60, 60, 80, 255)
SHOES = (150, 70, 60, 255)
LINE = (40, 30, 40, 255)


def layer():
    return Image.new('RGBA', (W, H), (0, 0, 0, 0))


def limb(d, a, b, width, fill):
    d.line([tuple(a), tuple(b)], fill=fill, width=int(width))
    for p in (a, b):
        r = width / 2
        d.ellipse([p[0] - r, p[1] - r, p[0] + r, p[1] + r], fill=fill)


def draw_layers(mood='neutral'):
    L = {}
    nose, neck = J['nose'], J['neck']
    head_c = (nose[0] - 22, nose[1] - 18)

    img = layer(); d = ImageDraw.Draw(img)  # back hair: a long fall behind the head and shoulders
    d.ellipse([head_c[0] - 92, head_c[1] - 92, head_c[0] + 92, head_c[1] + 96], fill=HAIR_DARK)
    d.rounded_rectangle([head_c[0] - 86, head_c[1], head_c[0] + 70, head_c[1] + 190], 40, fill=HAIR_DARK)
    L['hairb'] = img

    img = layer(); d = ImageDraw.Draw(img)  # face: skin, ear
    d.ellipse([head_c[0] - 70, head_c[1] - 74, head_c[0] + 70, head_c[1] + 80], fill=SKIN)
    d.ellipse([head_c[0] - 86, head_c[1] - 10, head_c[0] - 58, head_c[1] + 26], fill=SKIN)
    L['face'] = img

    img = layer(); d = ImageDraw.Draw(img)  # features: eyes, brows, mouth
    for ex in (J['eye_R'][0] - 6, J['eye_L'][0] - 6):
        ey = J['eye_R'][1] + 12
        if mood == 'joy':
            d.arc([ex - 13, ey - 10, ex + 13, ey + 10], 200, 340, fill=LINE, width=5)
        else:
            d.ellipse([ex - 9, ey - 13, ex + 9, ey + 13], fill=LINE)
            d.ellipse([ex - 3, ey - 9, ex + 3, ey - 3], fill=(255, 255, 255, 255))
        d.line([ex - 14, ey - 26 - (6 if mood == 'joy' else 0), ex + 12, ey - 28 - (6 if mood == 'joy' else 0)], fill=HAIR, width=5)
    mx, my = nose[0] - 8, nose[1] + 30
    if mood == 'joy':
        d.chord([mx - 22, my - 14, mx + 22, my + 20], 0, 180, fill=(170, 60, 70, 255))
    else:
        d.line([mx - 12, my, mx + 12, my], fill=(150, 70, 70, 255), width=4)
    L['mouth'] = img

    img = layer(); d = ImageDraw.Draw(img)  # front hair: bangs
    d.chord([head_c[0] - 80, head_c[1] - 96, head_c[0] + 84, head_c[1] + 30], 180, 360, fill=HAIR)
    d.polygon([(head_c[0] - 80, head_c[1] - 30), (head_c[0] - 40, head_c[1] - 12), (head_c[0] - 20, head_c[1] - 44),
               (head_c[0] + 20, head_c[1] - 10), (head_c[0] + 50, head_c[1] - 40), (head_c[0] + 84, head_c[1] - 20),
               (head_c[0] + 84, head_c[1] - 34), (head_c[0] - 80, head_c[1] - 34)], fill=HAIR)
    L['hairf'] = img

    img = layer(); d = ImageDraw.Draw(img)  # neck
    d.rectangle([neck[0] - 18, neck[1] - 40, neck[0] + 18, neck[1] + 20], fill=SKIN)
    L['neck'] = img

    img = layer(); d = ImageDraw.Draw(img)  # top: body and sleeves, like See-through's topwear
    sR, sL, hR, hL = J['shoulder_R'], J['shoulder_L'], J['hip_R'], J['hip_L']
    d.polygon([(sR[0] - 10, sR[1] - 12), (sL[0] + 10, sL[1] - 12), (hL[0] + 14, hL[1] - 40), (hR[0] - 14, hR[1] - 40)], fill=TOP)
    for side, col in (('R', TOP), ('L', TOP_DARK)):
        limb(d, J['shoulder_' + side], J['elbow_' + side], 46, col)
        limb(d, J['elbow_' + side], J['wrist_' + side], 38, col)
    L['topwear'] = img

    img = layer(); d = ImageDraw.Draw(img)  # hands
    for side in 'RL':
        w, e = J['wrist_' + side], J['elbow_' + side]
        hx, hy = w[0] + (w[0] - e[0]) * 0.25, w[1] + (w[1] - e[1]) * 0.25
        d.ellipse([hx - 20, hy - 22, hx + 20, hy + 22], fill=SKIN)
    L['handwear'] = img

    img = layer(); d = ImageDraw.Draw(img)  # skirt
    d.polygon([(hR[0] - 22, hR[1] - 50), (hL[0] + 22, hL[1] - 50), (hL[0] + 70, hL[1] + 90), (hR[0] - 74, hR[1] + 96)], fill=SKIRT)
    L['bottomwear'] = img

    img = layer(); d = ImageDraw.Draw(img)  # legs
    for side in 'RL':
        limb(d, J['hip_' + side], J['knee_' + side], 44, LEGS)
        limb(d, J['knee_' + side], J['ankle_' + side], 38, LEGS)
    L['legwear'] = img

    img = layer(); d = ImageDraw.Draw(img)  # shoes
    for side in 'RL':
        a = J['ankle_' + side]
        d.rounded_rectangle([a[0] - 26, a[1] - 10, a[0] + 40, a[1] + 26], 12, fill=SHOES)
    L['footwear'] = img
    return L


ORDER = ['hairb', 'legwear', 'footwear', 'bottomwear', 'topwear', 'handwear', 'neck', 'face', 'mouth', 'hairf']


def composite(L, background=(214, 214, 214, 255)):
    out = Image.new('RGBA', (W, H), background)
    for n in ORDER:
        out.alpha_composite(L[n])
    return out


def write_seethrough(L, folder):
    """Writes layers the way SeeThrough Save PSD does: cropped PNGs on a padded 1280 square, plus *_layers.json."""
    os.makedirs(folder, exist_ok=True)
    sz = max(W, H)
    px, py = (sz - W) // 2, (sz - H) // 2
    entries = []
    for depth, n in enumerate(reversed(ORDER)):
        sq = Image.new('RGBA', (sz, sz), (0, 0, 0, 0))
        sq.paste(L[n], (px, py))
        sq = sq.resize((CANVAS, CANVAS), Image.LANCZOS)
        box = sq.getbbox()
        crop = sq.crop(box)
        fname = f'pip_demo_{n}.png'
        crop.save(os.path.join(folder, fname), optimize=True)
        entries.append({'name': 'eyes' if n == 'mouth' else n, 'filename': fname, 'left': box[0], 'top': box[1],
                        'right': box[2], 'bottom': box[3], 'depth_median': 0.1 + depth * 0.05})
    with open(os.path.join(folder, 'pip_demo_layers.json'), 'w', encoding='utf-8') as f:
        json.dump({'prefix': 'pip_demo', 'layers': entries, 'width': CANVAS, 'height': CANVAS}, f, indent=2)


def write_pose(folder):
    """A DWPose-style keypoints file (normalized, as comfyui_controlnet_aux writes it)."""
    names = ['nose', 'neck', 'shoulder_R', 'elbow_R', 'wrist_R', 'shoulder_L', 'elbow_L', 'wrist_L', 'hip_R', 'knee_R',
             'ankle_R', 'hip_L', 'knee_L', 'ankle_L', 'eye_R', 'eye_L', 'ear_R', 'ear_L']
    flat = []
    for n in names:
        p = J.get(n)
        flat += [p[0] / W, p[1] / H, 1.0] if p else [0.0, 0.0, 0.0]
    with open(os.path.join(folder, 'pip_demo_pose.json'), 'w', encoding='utf-8') as f:
        json.dump([{'people': [{'pose_keypoints_2d': flat}], 'canvas_width': W, 'canvas_height': H}], f)


def main():
    src = os.path.join(ROOT, 'demo', 'source')
    os.makedirs(src, exist_ok=True)
    L = draw_layers()
    composite(L).convert('RGB').save(os.path.join(src, 'pip-master.png'))
    composite(L, (0, 0, 0, 0)).save(os.path.join(src, 'pip-master-transparent.png'))
    write_seethrough(L, src)
    write_pose(src)
    expr = os.path.join(ROOT, 'demo', 'expressions')
    os.makedirs(expr, exist_ok=True)
    composite(L).convert('RGB').save(os.path.join(expr, 'neutral.png'))
    composite(draw_layers('joy')).convert('RGB').save(os.path.join(expr, 'joy.png'))
    build = [sys.executable, os.path.join(HERE, 'build_rig.py'), '--pose', os.path.join(src, 'pip_demo_pose.json')]
    subprocess.run(build + ['--layers', os.path.join(src, 'pip_demo_layers.json'), '--master', os.path.join(src, 'pip-master.png'),
                            '--out', os.path.join(ROOT, 'demo', 'rig'), '--name', 'Pip'], check=True)
    subprocess.run(build + ['--cutout', os.path.join(src, 'pip-master-transparent.png'),
                            '--out', os.path.join(ROOT, 'demo', 'rig-quick'), '--name', 'Pip (quick mode)'], check=True)


if __name__ == '__main__':
    main()
