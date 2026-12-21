/**
 * Making a rig from one picture in the browser: the animator's "Rig a picture". It is the quick mode of
 * tools/build_rig.py in JavaScript: the background is removed (a flat background is keyed out from the edges), you
 * place the joints, and the parts are cut straight from the picture along the bones. Nothing hidden behind an arm is
 * painted in, so it works best with the arms clear of the body (the standard pose or a T-pose).
 *
 * The cut is a part label for every pixel (see LABELS), so it can be fixed by hand with a brush afterwards.
 * Hair can come as separate pictures (a bald master plus front and back hair layers), which become their own parts on
 * the head.
 *
 * Pictures here are { width, height, data } with RGBA bytes, like ImageData.
 */

import { RIG_VERSION, JOINTS, STANDARD_POSES, partOrder } from './rig-spec.js';

/** The parts a cut assigns pixels to; index 0 is "not part of the character". */
export const LABELS = ['', 'torso', 'head', 'arm_R_upper', 'arm_R_lower', 'arm_L_upper', 'arm_L_lower', 'leg_R', 'leg_L', 'hand_R', 'hand_L'];
const L = Object.fromEntries(LABELS.map((n, i) => [n, i]));

const BONE_OF = {
    arm_L_upper: 'upper_arm_L', arm_L_lower: 'forearm_L', leg_L: 'thigh_L', leg_R: 'thigh_R', torso: 'torso',
    head: 'head', arm_R_upper: 'upper_arm_R', arm_R_lower: 'forearm_R', hair_front: 'head', hair_back: 'head',
    hand_R: 'hand_R', hand_L: 'hand_L',
};

/** How far along the forearm (elbow 0, wrist 1) a pixel is. */
function along(x, y, e, wr) {
    const vx = wr[0] - e[0], vy = wr[1] - e[1];
    const l2 = vx * vx + vy * vy || 1;
    return ((x - e[0]) * vx + (y - e[1]) * vy) / l2;
}

export function standardJoints(width, height, facing = 'right') {
    const std = STANDARD_POSES[facing === 'front' ? 'front' : 'right'];
    const sx = width / 832, sy = height / 1216;
    return Object.fromEntries(Object.entries(std).map(([k, [x, y]]) => [k, [x * sx, y * sy]]));
}
export const STANDARD_JOINTS = STANDARD_POSES.right;

/** Which way a character faces, from its joints: square to the viewer when the nose sits over the neck. */
export function guessFacing(j) {
    const span = Math.abs(j.shoulder_L[0] - j.shoulder_R[0]) || 1;
    const off = (j.nose[0] - j.neck[0]) / span;
    const mid = (j.shoulder_L[0] + j.shoulder_R[0]) / 2;
    const tilt = (j.neck[0] - mid) / span;
    if (Math.abs(off) < 0.12 && Math.abs(tilt) < 0.12) return 'front';
    return off < 0 ? 'left' : 'right';
}

/** The pairs of joints that mirror each other, for symmetry while placing them. */
export const MIRROR = {
    shoulder_R: 'shoulder_L', elbow_R: 'elbow_L', wrist_R: 'wrist_L', hip_R: 'hip_L', knee_R: 'knee_L', ankle_R: 'ankle_L',
    shoulder_L: 'shoulder_R', elbow_L: 'elbow_R', wrist_L: 'wrist_R', hip_L: 'hip_R', knee_L: 'knee_R', ankle_L: 'ankle_R',
};

/**
 * Moves one joint; with symmetry on, its partner on the other side moves to the mirror place across the body's middle
 * (the neck's x), and moving the nose or neck sideways moves nothing else.
 */
export function moveJoint(joints, name, p, symmetric = false) {
    const out = { ...joints, [name]: [p[0], p[1]] };
    const twin = MIRROR[name];
    if (symmetric && twin) {
        const cx = out.neck[0];
        out[twin] = [2 * cx - p[0], p[1]];
    }
    return out;
}

/** The 14 joints from a DWPose / OpenPose keypoints JSON (Save Pose Keypoints), in pixels of a picture this size. */
export function jointsFromPose(json, width, height) {
    const frame = Array.isArray(json) ? json[0] : json;
    const people = frame?.people || [];
    if (!people.length) throw new Error('The keypoints file has no person in it.');
    const flat = people[0].pose_keypoints_2d || [];
    const cw = Number(frame.canvas_width) || width, ch = Number(frame.canvas_height) || height;
    const values = flat.filter((_, i) => i % 3 !== 2);
    const normalized = Math.max(...values) <= 1.5;
    const order = ['nose', 'neck', 'shoulder_R', 'elbow_R', 'wrist_R', 'shoulder_L', 'elbow_L', 'wrist_L', 'hip_R', 'knee_R', 'ankle_R', 'hip_L', 'knee_L', 'ankle_L'];
    const out = {};
    order.forEach((name, i) => {
        const [x, y, c] = flat.slice(i * 3, i * 3 + 3);
        if (!(c > 0)) return;
        out[name] = normalized ? [x * width, y * height] : [x * width / cw, y * height / ch];
    });
    const missing = order.filter(n => !out[n]);
    if (missing.length) throw new Error(`The keypoints file is missing ${missing.join(', ')}.`);
    return out;
}

/**
 * The picture with its background made transparent. A picture that already has transparency is kept as it is;
 * otherwise the background colour is taken from the corners and keyed out by flooding in from the edges, so the
 * same grey inside the character stays.
 */
export function removeBackground(img, tolerance = 18) {
    const { width: w, height: h } = img;
    const data = new Uint8ClampedArray(img.data);
    let transparent = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] < 250) { transparent++; if (transparent > w) break; }
    if (transparent > w) return { width: w, height: h, data, keyed: false };
    const corners = [0, w - 1, (h - 1) * w, h * w - 1].map(p => [data[p * 4], data[p * 4 + 1], data[p * 4 + 2]]);
    const bg = [0, 1, 2].map(c => corners.reduce((s, k) => s + k[c], 0) / 4);
    const near = (p) => Math.max(Math.abs(data[p * 4] - bg[0]), Math.abs(data[p * 4 + 1] - bg[1]), Math.abs(data[p * 4 + 2] - bg[2])) <= tolerance;
    const seen = new Uint8Array(w * h);
    const stack = [];
    const push = (p) => { if (!seen[p] && near(p)) { seen[p] = 1; stack.push(p); } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    while (stack.length) {
        const p = stack.pop();
        data[p * 4 + 3] = 0;
        const x = p % w, y = (p / w) | 0;
        if (x > 0) push(p - 1);
        if (x < w - 1) push(p + 1);
        if (y > 0) push(p - w);
        if (y < h - 1) push(p + w);
    }
    for (let p = 0; p < w * h; p++) {
        if (seen[p]) continue;
        const x = p % w, y = (p / w) | 0;
        const bgN = (x > 0 && seen[p - 1]) + (x < w - 1 && seen[p + 1]) + (y > 0 && seen[p - w]) + (y < h - 1 && seen[p + w]);
        if (bgN >= 2) data[p * 4 + 3] = 140;
    }
    return { width: w, height: h, data, keyed: true };
}

const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

function segDist(px, py, a, b) {
    const vx = b[0] - a[0], vy = b[1] - a[1];
    const l2 = vx * vx + vy * vy || 1;
    let t = ((px - a[0]) * vx + (py - a[1]) * vy) / l2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = px - (a[0] + t * vx), dy = py - (a[1] + t * vy);
    return Math.sqrt(dx * dx + dy * dy);
}

/** How far the picture reaches on each side of the bone a-b at fraction t (see build_rig.py half_widths). */
function halfWidths(alpha, w, h, a, b, t, limit) {
    const cx = a[0] + (b[0] - a[0]) * t, cy = a[1] + (b[1] - a[1]) * t;
    const len = dist(a, b) || 1;
    const nx = -(b[1] - a[1]) / len, ny = (b[0] - a[0]) / len;
    return [1, -1].map(sign => {
        let reach = 0, gap = 0, d = 0;
        while (d < limit) {
            const x = Math.round(cx + sign * nx * d), y = Math.round(cy + sign * ny * d);
            if (x < 0 || y < 0 || x >= w || y >= h) break;
            if (alpha[y * w + x]) { reach = d; gap = 0; } else if (++gap > 2) break;
            d += 1;
        }
        return [reach, d >= limit];
    });
}

function armRadius(alpha, w, h, s, e, wr, upperLen) {
    const limit = 0.45 * upperLen;
    const samples = [];
    for (const [a, b] of [[s, e], [e, wr]]) {
        for (const t of [0.45, 0.6, 0.75]) {
            const [[r1, c1], [r2, c2]] = halfWidths(alpha, w, h, a, b, t, limit);
            if (c1 && c2) continue;
            samples.push(c1 || c2 ? 2 * (c1 ? r2 : r1) : r1 + r2);
        }
    }
    if (!samples.length) return Math.max(12, 0.2 * upperLen);
    samples.sort((x, y) => x - y);
    const width = samples[samples.length >> 1];
    return Math.min(0.3 * upperLen, Math.max(8, 0.5 * width * 1.25 + 3));
}

/**
 * Gives small islands of a part to the part around them: a fingertip the arm missed joins the hand, a lock of hair
 * cut off from the head joins the head. Each part keeps its largest piece; any other piece goes to the part it
 * touches most. Changes `labels` in place.
 */
export function tidyLabels(labels, w, h) {
    const comp = new Int32Array(w * h).fill(-1);
    const pieces = [];
    const stack = [];
    for (let p0 = 0; p0 < w * h; p0++) {
        if (!labels[p0] || comp[p0] >= 0) continue;
        const lab = labels[p0], id = pieces.length;
        const piece = { lab, pixels: [], touch: new Map() };
        comp[p0] = id; stack.push(p0);
        while (stack.length) {
            const p = stack.pop();
            piece.pixels.push(p);
            const x = p % w;
            for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
                if (q < 0 || q >= w * h || !labels[q]) continue;
                if (labels[q] === lab) { if (comp[q] < 0) { comp[q] = id; stack.push(q); } }
                else piece.touch.set(labels[q], (piece.touch.get(labels[q]) || 0) + 1);
            }
        }
        pieces.push(piece);
    }
    const biggest = new Map();
    for (const pc of pieces) if (!biggest.has(pc.lab) || pc.pixels.length > biggest.get(pc.lab).pixels.length) biggest.set(pc.lab, pc);
    let moved = 0;
    for (const pc of pieces) {
        if (biggest.get(pc.lab) === pc || !pc.touch.size) continue;
        const to = [...pc.touch.entries()].sort((a, b) => b[1] - a[1])[0][0];
        for (const p of pc.pixels) labels[p] = to;
        moved += pc.pixels.length;
    }
    return moved;
}

/**
 * Cuts the picture into parts: a label (index into LABELS) for every pixel, plus the face mask.
 *
 * - Head: everything above the neck line between the shoulders (so a tall ponytail stays with the head).
 * - Arms: the pixels in a capsule along shoulder, elbow, wrist and on past the hand, measured to the arm's thickness.
 * - Legs: everything below the hip line, split by which leg it is nearest.
 * - Body: the rest, from the neck to the hips.
 */
export function cutLabels(img, j, { hands = true } = {}) {
    const { width: w, height: h, data } = img;
    const n = w * h;
    const alpha = new Uint8Array(n);
    for (let p = 0; p < n; p++) alpha[p] = data[p * 4 + 3] > 8 ? 1 : 0;
    const labels = new Uint8Array(n);
    const neck = j.neck, nose = j.nose;
    const nn = dist(neck, nose);
    const neckLine = neck[1] - 0.12 * nn;
    const sx0 = Math.min(j.shoulder_R[0], j.shoulder_L[0]), sx1 = Math.max(j.shoulder_R[0], j.shoulder_L[0]);
    const margin = 0.2 * (sx1 - sx0);
    const hipsY = (j.hip_R[1] + j.hip_L[1]) / 2;
    const faceR = 0.9 * nn;
    const face = new Uint8Array(n);

    for (let y = 0; y < h && y < neckLine; y++) for (let x = Math.max(0, Math.floor(sx0 - margin)); x <= Math.min(w - 1, Math.ceil(sx1 + margin)); x++) {
        const p = y * w + x;
        if (!alpha[p]) continue;
        labels[p] = L.head;
        if (Math.hypot(x - nose[0], y - nose[1]) <= faceR) face[p] = 1;
    }
    for (const side of ['R', 'L']) {
        const s = j[`shoulder_${side}`], e = j[`elbow_${side}`], wr = j[`wrist_${side}`];
        const upperLen = dist(s, e), lowerLen = dist(e, wr);
        const free = new Uint8Array(n);
        for (let p = 0; p < n; p++) free[p] = alpha[p] && !labels[p] ? 1 : 0;
        const r = armRadius(free, w, h, s, e, wr, upperLen);
        const start = lerp(s, e, 0.16);
        const handEnd = lerp(e, wr, 1 + 0.9 * Math.min(1, upperLen / Math.max(lowerLen, 1)));
        const up = L[`arm_${side}_upper`], low = L[`arm_${side}_lower`], hand = L[`hand_${side}`];
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            const p = y * w + x;
            if (!free[p]) continue;
            const dUp = segDist(x, y, start, e), dLow = segDist(x, y, e, handEnd);
            if (Math.min(dUp, dLow) > r) continue;
            labels[p] = dLow < dUp ? (hands && along(x, y, e, wr) >= 1 ? hand : low) : up;
        }
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!alpha[p] || labels[p]) continue;
        if (y > hipsY) {
            const dR = Math.min(segDist(x, y, j.hip_R, j.knee_R), segDist(x, y, j.knee_R, j.ankle_R));
            const dL = Math.min(segDist(x, y, j.hip_L, j.knee_L), segDist(x, y, j.knee_L, j.ankle_L));
            labels[p] = dR <= dL ? L.leg_R : L.leg_L;
        } else labels[p] = L.torso;
    }
    tidyLabels(labels, w, h);
    for (let p = 0; p < n; p++) if (labels[p] !== L.head) face[p] = 0;
    return { labels, face };
}

/** Kept for 0.1 callers: the masks per part. */
export function cutMasks(img, j) {
    const { labels, face } = cutLabels(img, j);
    const masks = {};
    for (let i = 1; i < LABELS.length; i++) {
        const m = new Uint8Array(labels.length);
        for (let p = 0; p < labels.length; p++) if (labels[p] === i) m[p] = 1;
        masks[LABELS[i]] = m;
    }
    return { masks, face };
}

/**
 * Brushes part of the cut by hand: every pixel of the character inside the circle goes to `label` (0 takes it out of
 * every part). Returns the changes, [pixel, old label] pairs, for undo.
 */
export function paintLabels(labels, alphaOf, w, h, cx, cy, radius, label) {
    const changes = [];
    const r2 = radius * radius;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(h - 1, Math.ceil(cy + radius)); y++) {
        for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(w - 1, Math.ceil(cx + radius)); x++) {
            if ((x - cx) ** 2 + (y - cy) ** 2 > r2) continue;
            const p = y * w + x;
            if (!alphaOf(p) || labels[p] === label) continue;
            changes.push(p, labels[p]);
            labels[p] = label;
        }
    }
    return changes;
}

function bboxOf(test, w, h, pad = 2) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!test(y * w + x)) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) return null;
    return [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(w, x1 + 1 + pad), Math.min(h, y1 + 1 + pad)];
}

function crop(img, test, box, alphaOnly = false) {
    const [x0, y0, x1, y1] = box;
    const cw = x1 - x0, chh = y1 - y0;
    const out = new Uint8ClampedArray(cw * chh * 4);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
        const p = (y + y0) * img.width + (x + x0);
        const q = (y * cw + x) * 4;
        if (!test(p)) continue;
        if (alphaOnly) { out[q] = out[q + 1] = out[q + 2] = 255; out[q + 3] = img.data[p * 4 + 3]; continue; }
        out[q] = img.data[p * 4]; out[q + 1] = img.data[p * 4 + 1]; out[q + 2] = img.data[p * 4 + 2]; out[q + 3] = img.data[p * 4 + 3];
    }
    return { width: cw, height: chh, data: out };
}

/**
 * A whole rig from a transparent picture, its joints and (optionally) a cut already made or fixed by hand, plus
 * optional hair layers the same size as the picture.
 *
 * @param {{ labels?: Uint8Array, face?: Uint8Array, facing?: string, hairFront?: object, hairBack?: object }} [opts]
 * @returns {{ rig: object, files: { name: string, image: { width, height, data } }[], problems: string[], cut: object }}
 */
export function buildRig(img, joints, name = '', opts = {}) {
    const problems = [];
    for (const k of JOINTS) if (!joints[k]) problems.push(`The ${k} joint is not placed.`);
    if (problems.length) return { rig: null, files: [], problems, cut: null };
    const cut = opts.labels ? { labels: opts.labels, face: opts.face || new Uint8Array(img.width * img.height) } : cutLabels(img, joints, { hands: opts.hands !== false });
    const { width: w, height: h } = img;
    const facing = opts.facing || guessFacing(joints);
    const files = [];
    const parts = [];
    const extra = { hair_back: opts.hairBack, hair_front: opts.hairFront };
    const nn = dist(joints.neck, joints.nose);
    const bandTop = joints.neck[1] - 0.12 * nn, bandBottom = joints.neck[1] + 0.12 * nn;
    const sx0 = Math.min(joints.shoulder_R[0], joints.shoulder_L[0]), sx1 = Math.max(joints.shoulder_R[0], joints.shoulder_L[0]);
    const hipsY = (joints.hip_R[1] + joints.hip_L[1]) / 2;
    const thigh = dist(joints.hip_R, joints.knee_R);
    const hipBand = (p) => {
        const y = (p / w) | 0;
        return y >= hipsY && y <= hipsY + 0.12 * thigh;
    };
    const neckBand = (p) => {
        const y = (p / w) | 0, x = p % w;
        return y >= bandTop && y <= bandBottom && x > sx0 && x < sx1;
    };
    for (const part of partOrder(facing)) {
        if (part === 'face') continue;
        if (extra[part]) {
            const hair = extra[part];
            if (hair.width !== w || hair.height !== h) { problems.push(`The ${part.replace('_', ' ')} picture must be ${w} × ${h} like the master.`); continue; }
            const test = (p) => hair.data[p * 4 + 3] > 8;
            const box = bboxOf(test, w, h);
            if (!box) continue;
            files.push({ name: `${part}.png`, image: crop(hair, test, box) });
            parts.push({ name: part, file: `${part}.png`, offset: [box[0], box[1]], bone: BONE_OF[part] });
            continue;
        }
        const label = L[part];
        if (!label) continue;
        // The head also keeps a thin band of the body under the neck line, so a tilted head shows no gap.
        // Likewise the body keeps a band of the legs under the hip line, so a lean shows no gap at the waist.
        // A hand keeps the end of its forearm, so a turned wrist shows no gap.
        const wristBand = (side) => (p) => cut.labels[p] === L[`arm_${side}_lower`] && along(p % w, (p / w) | 0, joints[`elbow_${side}`], joints[`wrist_${side}`]) >= 0.88;
        const test = part === 'head' ? (p) => cut.labels[p] === label || (cut.labels[p] === L.torso && neckBand(p))
            : part === 'torso' ? (p) => cut.labels[p] === label || ((cut.labels[p] === L.leg_R || cut.labels[p] === L.leg_L) && hipBand(p))
                : part === 'hand_R' || part === 'hand_L' ? ((band) => (p) => cut.labels[p] === label || band(p))(wristBand(part.slice(-1)))
                    : (p) => cut.labels[p] === label;
        if ((part === 'hand_R' || part === 'hand_L') && !cut.labels.some(v => v === label)) continue;
        const box = bboxOf(test, w, h);
        if (!box) { if (part === 'torso' || part === 'head') problems.push(`The ${part} came out empty: check the joints.`); continue; }
        files.push({ name: `${part}.png`, image: crop(img, test, box) });
        parts.push({ name: part, file: `${part}.png`, offset: [box[0], box[1]], bone: BONE_OF[part] });
    }
    const rig = {
        paperdoll: RIG_VERSION, name, size: [w, h], facing, source: 'animator',
        joints: Object.fromEntries(JOINTS.map(k => [k, joints[k].map(v => Math.round(v * 10) / 10)])),
        anchors: {}, parts,
    };
    // Where each hand ends: its farthest pixel along the forearm, so the wrist turns the hand the way it points.
    for (const side of ['R', 'L']) {
        const label = L[`hand_${side}`];
        const e = joints[`elbow_${side}`], wr = joints[`wrist_${side}`];
        let best = 0;
        for (let p = 0; p < w * h; p++) if (cut.labels[p] === label) best = Math.max(best, along(p % w, (p / w) | 0, e, wr) - 1);
        if (best > 0.05) rig.joints[`hand_tip_${side}`] = [wr[0] + (wr[0] - e[0]) * best, wr[1] + (wr[1] - e[1]) * best].map(v => Math.round(v * 10) / 10);
    }
    const headTest = (p) => cut.labels[p] === L.head || (opts.hairFront?.data[p * 4 + 3] > 8) || (opts.hairBack?.data[p * 4 + 3] > 8);
    const headBox = bboxOf(headTest, w, h, 0);
    if (headBox) rig.anchors.head_top = [Math.round(joints.nose[0]), headBox[1]];
    const fb = bboxOf(p => cut.face[p], w, h, 0);
    if (fb) {
        const grow = Math.round(0.08 * Math.max(fb[2] - fb[0], fb[3] - fb[1]));
        const box = [Math.max(0, fb[0] - grow), Math.max(0, fb[1] - grow), Math.min(w, fb[2] + grow), Math.min(h, fb[3] + grow)];
        files.push({ name: 'face_mask.png', image: crop(img, p => cut.face[p], box, true) });
        rig.face = { box: [box[0], box[1], box[2] - box[0], box[3] - box[1]], mask: 'face_mask.png' };
    }
    return { rig, files, problems, cut };
}

/**
 * Splits the hair off a second copy of the master that has hair, when the master itself is bald (made from it with
 * Qwen Image 2.1, or the other way round, so the two line up pixel for pixel). Hair over the bald figure is front
 * hair; hair beside or behind it is back hair. Both come back the size of the master, transparent elsewhere.
 *
 * @param {{ width, height, data }} bald the bald master, background removed
 * @param {{ width, height, data }} haired the same picture with hair, background removed
 * @param {number} [tolerance] colour difference (0 to 255, per channel) that counts as changed
 * @returns {{ front, back, pixels: number } | null} null when the sizes differ
 */
export function splitHair(bald, haired, tolerance = 28) {
    const { width: w, height: h } = bald;
    if (haired.width !== w || haired.height !== h) return null;
    const changed = new Uint8Array(w * h);
    for (let p = 0; p < w * h; p++) {
        const a = haired.data[p * 4 + 3];
        if (a <= 8) continue;
        const ba = bald.data[p * 4 + 3];
        let d = 0;
        for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(haired.data[p * 4 + c] - bald.data[p * 4 + c]));
        if (ba <= 8 || d > tolerance) changed[p] = 1;
    }
    // Drop specks (a slightly different shade on a sleeve is not hair): keep pieces of at least 0.05% of the picture.
    const seen = new Uint8Array(w * h);
    const min = Math.max(24, Math.round(w * h * 0.0005));
    const stack = [];
    for (let p0 = 0; p0 < w * h; p0++) {
        if (!changed[p0] || seen[p0]) continue;
        const piece = [];
        seen[p0] = 1; stack.push(p0);
        while (stack.length) {
            const p = stack.pop();
            piece.push(p);
            const x = p % w;
            for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) {
                if (q >= 0 && q < w * h && changed[q] && !seen[q]) { seen[q] = 1; stack.push(q); }
            }
        }
        if (piece.length < min) for (const p of piece) changed[p] = 0;
    }
    const front = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    const back = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    let pixels = 0;
    for (let p = 0; p < w * h; p++) {
        if (!changed[p]) continue;
        pixels++;
        const to = bald.data[p * 4 + 3] > 8 ? front : back;
        for (let c = 0; c < 4; c++) to.data[p * 4 + c] = haired.data[p * 4 + c];
    }
    return { front, back, pixels };
}

/**
 * A hand shape from a second copy of the master where only a hand was changed (by the hand-pose workflow): the
 * picture of that hand, to swap in when a clip asks for the shape. The hand is what changed near the wrist, plus what
 * was hand and still is. Which hand changed is worked out unless `hand` says.
 *
 * @param {{ width, height, data }} master the master, background removed
 * @param {{ width, height, data }} other the copy with the new hand, background removed
 * @param {object} rig the rig built from the master (its joints)
 * @param {Uint8Array} labels the master's cut
 * @param {'hand_R'|'hand_L'} [hand]
 * @returns {{ hand: string, image: object, offset: number[] } | { problem: string }}
 */
export function handShape(master, other, rig, labels, hand, tolerance = 28) {
    const { width: w, height: h } = master;
    if (other.width !== w || other.height !== h) return { problem: `The picture must be ${w} × ${h} like the master.` };
    const j = rig.joints;
    const zone = (side) => {
        const e = j[`elbow_${side}`], wr = j[`wrist_${side}`];
        const reach = 1.6 * Math.hypot(wr[0] - e[0], wr[1] - e[1]);
        return { cx: wr[0] + (wr[0] - e[0]) * 0.3, cy: wr[1] + (wr[1] - e[1]) * 0.3, r: reach };
    };
    const changedAt = (p) => {
        const a = other.data[p * 4 + 3] > 8, b = master.data[p * 4 + 3] > 8;
        if (a !== b) return a; // new pixels count; pixels that went away are simply not in the new hand
        if (!a) return false;
        let d = 0;
        for (let c = 0; c < 3; c++) d = Math.max(d, Math.abs(other.data[p * 4 + c] - master.data[p * 4 + c]));
        return d > tolerance;
    };
    const count = (side) => {
        const z = zone(side);
        let n = 0;
        for (let y = Math.max(0, Math.floor(z.cy - z.r)); y < Math.min(h, z.cy + z.r); y++) for (let x = Math.max(0, Math.floor(z.cx - z.r)); x < Math.min(w, z.cx + z.r); x++) {
            if ((x - z.cx) ** 2 + (y - z.cy) ** 2 <= z.r * z.r && changedAt(y * w + x)) n++;
        }
        return n;
    };
    const side = hand ? hand.slice(-1) : (count('R') >= count('L') ? 'R' : 'L');
    const z = zone(side);
    const label = L[`hand_${side}`];
    const keep = new Uint8Array(w * h);
    let n = 0;
    for (let y = Math.max(0, Math.floor(z.cy - z.r)); y < Math.min(h, z.cy + z.r); y++) for (let x = Math.max(0, Math.floor(z.cx - z.r)); x < Math.min(w, z.cx + z.r); x++) {
        const p = y * w + x;
        if ((x - z.cx) ** 2 + (y - z.cy) ** 2 > z.r * z.r || other.data[p * 4 + 3] <= 8) continue;
        if (labels[p] === label || changedAt(p)) { keep[p] = 1; n++; }
    }
    if (n < 30) return { problem: 'Nothing changed near either hand: is this the same picture with a new hand?' };
    const box = bboxOf(p => keep[p], w, h);
    return { hand: `hand_${side}`, image: crop(other, p => keep[p], box), offset: [box[0], box[1]] };
}
