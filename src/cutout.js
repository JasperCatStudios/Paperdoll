/**
 * Making a rig from one picture in the browser: the animator's "Rig a picture". It is the quick mode of
 * tools/build_rig.py in JavaScript: the background is removed (a flat background is keyed out from the edges), you
 * place the joints, and the parts are cut straight from the picture along the bones. Nothing hidden behind an arm is
 * painted in, so it works best on the standard pose with the arms clear of the body.
 *
 * Pictures here are { width, height, data } with RGBA bytes, like ImageData.
 */

import { RIG_VERSION, JOINTS } from './rig-spec.js';

/** The joints drawn in the standard pose file (workflow/poses), for an 832 x 1216 picture. */
export const STANDARD_JOINTS = {
    nose: [440, 178], neck: [410, 282],
    shoulder_R: [325, 298], elbow_R: [268, 462], wrist_R: [210, 615],
    shoulder_L: [476, 292], elbow_L: [520, 458], wrist_L: [560, 610],
    hip_R: [368, 612], knee_R: [352, 862], ankle_R: [335, 1110],
    hip_L: [452, 608], knee_L: [470, 856], ankle_L: [488, 1100],
};

export function standardJoints(width, height) {
    const sx = width / 832, sy = height / 1216;
    return Object.fromEntries(Object.entries(STANDARD_JOINTS).map(([k, [x, y]]) => [k, [x * sx, y * sy]]));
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
    // Soften the one-pixel edge so the cut-out does not look jagged.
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
    const L = dist(a, b) || 1;
    const nx = -(b[1] - a[1]) / L, ny = (b[0] - a[0]) / L;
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
 * Cuts the parts. Returns, for each part, a mask (one byte per pixel) over the whole picture, plus the face mask.
 */
export function cutMasks(img, j) {
    const { width: w, height: h, data } = img;
    const n = w * h;
    const alpha = new Uint8Array(n);
    for (let p = 0; p < n; p++) alpha[p] = data[p * 4 + 3] > 8 ? 1 : 0;
    const neck = j.neck, nose = j.nose;
    const nn = dist(neck, nose);
    const headR = 1.45 * nn * 1.6;
    const faceR = 0.9 * nn;
    const hipsY = (j.hip_R[1] + j.hip_L[1]) / 2;
    const masks = {};
    for (const name of ['head', 'arm_near_upper', 'arm_near_lower', 'arm_far_upper', 'arm_far_lower', 'leg_near', 'leg_far', 'torso']) masks[name] = new Uint8Array(n);
    const face = new Uint8Array(n);
    const taken = new Uint8Array(n);

    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!alpha[p]) continue;
        if (y < neck[1] - 0.12 * nn && Math.hypot(x - nose[0], y - nose[1]) <= headR) {
            masks.head[p] = 1; taken[p] = 1;
            if (Math.hypot(x - nose[0], y - nose[1]) <= faceR) face[p] = 1;
        }
    }
    for (const [side, nf] of [['R', 'near'], ['L', 'far']]) {
        const s = j[`shoulder_${side}`], e = j[`elbow_${side}`], wr = j[`wrist_${side}`];
        const upperLen = dist(s, e), lowerLen = dist(e, wr);
        const free = new Uint8Array(n);
        for (let p = 0; p < n; p++) free[p] = alpha[p] && !taken[p] ? 1 : 0;
        const r = armRadius(free, w, h, s, e, wr, upperLen);
        const start = lerp(s, e, 0.16);
        const handEnd = lerp(e, wr, 1 + 0.55 * Math.min(1, upperLen / Math.max(lowerLen, 1)));
        const maxY = hipsY + 0.6 * lowerLen;
        const up = masks[`arm_${nf}_upper`], low = masks[`arm_${nf}_lower`];
        for (let y = 0; y < h; y++) {
            if (y > maxY) break;
            for (let x = 0; x < w; x++) {
                const p = y * w + x;
                if (!free[p]) continue;
                const dUp = segDist(x, y, start, e), dLow = segDist(x, y, e, handEnd);
                if (Math.min(dUp, dLow) > r) continue;
                taken[p] = 1;
                if (dLow < dUp) low[p] = 1; else up[p] = 1;
                if (Math.hypot(x - e[0], y - e[1]) <= r * 0.95) { up[p] = 1; low[p] = 1; }
            }
        }
    }
    const legTop = hipsY + 0.25 * dist(j.hip_R, j.knee_R);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x;
        if (!alpha[p] || taken[p]) continue;
        if (y > legTop) {
            const dR = Math.min(segDist(x, y, j.hip_R, j.knee_R), segDist(x, y, j.knee_R, j.ankle_R));
            const dL = Math.min(segDist(x, y, j.hip_L, j.knee_L), segDist(x, y, j.knee_L, j.ankle_L));
            (dR <= dL ? masks.leg_near : masks.leg_far)[p] = 1;
        } else masks.torso[p] = 1;
    }
    // The torso keeps small discs at the shoulders so an arm's root never shows a gap.
    for (const side of ['R', 'L']) {
        const s = j[`shoulder_${side}`], e = j[`elbow_${side}`];
        const c = lerp(s, e, 0.12), r = Math.max(10, 0.22 * dist(s, e));
        for (let y = Math.max(0, Math.floor(c[1] - r)); y <= Math.min(h - 1, Math.ceil(c[1] + r)); y++) {
            for (let x = Math.max(0, Math.floor(c[0] - r)); x <= Math.min(w - 1, Math.ceil(c[0] + r)); x++) {
                const p = y * w + x;
                if (alpha[p] && !masks.head[p] && Math.hypot(x - c[0], y - c[1]) <= r) masks.torso[p] = 1;
            }
        }
    }
    return { masks, face };
}

function bbox(mask, w, h, pad = 2) {
    let x0 = w, y0 = h, x1 = -1, y1 = -1;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        if (!mask[y * w + x]) continue;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (x1 < 0) return null;
    return [Math.max(0, x0 - pad), Math.max(0, y0 - pad), Math.min(w, x1 + 1 + pad), Math.min(h, y1 + 1 + pad)];
}

function crop(img, mask, box, alphaOnly = false) {
    const [x0, y0, x1, y1] = box;
    const cw = x1 - x0, chh = y1 - y0;
    const out = new Uint8ClampedArray(cw * chh * 4);
    for (let y = 0; y < chh; y++) for (let x = 0; x < cw; x++) {
        const p = (y + y0) * img.width + (x + x0);
        const q = (y * cw + x) * 4;
        if (!mask[p]) continue;
        if (alphaOnly) { out[q] = out[q + 1] = out[q + 2] = 255; out[q + 3] = img.data[p * 4 + 3]; continue; }
        out[q] = img.data[p * 4]; out[q + 1] = img.data[p * 4 + 1]; out[q + 2] = img.data[p * 4 + 2]; out[q + 3] = img.data[p * 4 + 3];
    }
    return { width: cw, height: chh, data: out };
}

const BONE_OF = {
    arm_far_upper: 'upper_arm_L', arm_far_lower: 'forearm_L', leg_far: 'thigh_L', leg_near: 'thigh_R', torso: 'torso',
    head: 'head', arm_near_upper: 'upper_arm_R', arm_near_lower: 'forearm_R',
};
const ORDER = ['arm_far_upper', 'arm_far_lower', 'leg_far', 'leg_near', 'torso', 'head', 'arm_near_upper', 'arm_near_lower'];

/**
 * A whole rig from a transparent picture and its joints: rig.json and the part pictures to save beside it.
 * @returns {{ rig: object, files: { name: string, image: { width, height, data } }[], problems: string[] }}
 */
export function buildRig(img, joints, name = '') {
    const problems = [];
    for (const k of JOINTS) if (!joints[k]) problems.push(`The ${k} joint is not placed.`);
    if (problems.length) return { rig: null, files: [], problems };
    const { masks, face } = cutMasks(img, joints);
    const { width: w, height: h } = img;
    const files = [];
    const parts = [];
    for (const part of ORDER) {
        const box = bbox(masks[part], w, h);
        if (!box) { if (part === 'torso' || part === 'head') problems.push(`The ${part} came out empty: check the joints.`); continue; }
        files.push({ name: `${part}.png`, image: crop(img, masks[part], box) });
        parts.push({ name: part, file: `${part}.png`, offset: [box[0], box[1]], bone: BONE_OF[part] });
    }
    const rig = {
        paperdoll: RIG_VERSION, name, size: [w, h], facing: 'right', source: 'animator',
        joints: Object.fromEntries(JOINTS.map(k => [k, joints[k].map(v => Math.round(v * 10) / 10)])),
        anchors: {}, parts,
    };
    const headBox = bbox(masks.head, w, h, 0);
    if (headBox) rig.anchors.head_top = [Math.round(joints.nose[0]), headBox[1]];
    const fb = bbox(face, w, h, 0);
    if (fb) {
        const grow = Math.round(0.08 * Math.max(fb[2] - fb[0], fb[3] - fb[1]));
        const box = [Math.max(0, fb[0] - grow), Math.max(0, fb[1] - grow), Math.min(w, fb[2] + grow), Math.min(h, fb[3] + grow)];
        files.push({ name: 'face_mask.png', image: crop(img, face, box, true) });
        rig.face = { box: [box[0], box[1], box[2] - box[0], box[3] - box[1]], mask: 'face_mask.png' };
    }
    return { rig, files, problems };
}
