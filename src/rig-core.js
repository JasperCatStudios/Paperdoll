/**
 * Paperdoll's rules, with no browser in them: reading a rig.json, posing the shared skeleton, reaching a hand to a
 * point, sampling a clip, and the order two puppets are drawn in when they share a canvas. The player (render.js) and
 * the SillyTavern side (index.js) use these; tests/*.test.mjs run them in Node.
 *
 * Coordinates are the rig picture's pixels, x to the right and y down, like a canvas. A bone's turn is in degrees,
 * positive clockwise on screen. A matrix is [a, b, c, d, e, f] as in CanvasRenderingContext2D.setTransform.
 */

import {
    RIG_VERSION, JOINTS, BONES, ARMS, PARTS, PART_NAMES, BONE_NAMES, ANCHORS, ROOT_CHANNELS, REACH_CHANNELS, OLD_PART_NAMES,
    STANDARD_POSES, FITTED_BONES, EXTRA_JOINTS, partOrder,
} from './rig-spec.js';

/** A part name as it is now (0.1 rigs and clips said near and far). */
export const partName = (name) => OLD_PART_NAMES[name] || name;

const DEG = Math.PI / 180;

/* ---- matrices ---------------------------------------------------------------------------------------------------- */

export const IDENTITY = Object.freeze([1, 0, 0, 1, 0, 0]);

export function mul(m, n) {
    return [
        m[0] * n[0] + m[2] * n[1],
        m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3],
        m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4],
        m[1] * n[4] + m[3] * n[5] + m[5],
    ];
}

export function translate(x, y) { return [1, 0, 0, 1, x, y]; }

export function rotate(rad) {
    const c = Math.cos(rad), s = Math.sin(rad);
    return [c, s, -s, c, 0, 0];
}

export function scale(sx, sy = sx) { return [sx, 0, 0, sy, 0, 0]; }

/** Turning by `rad` around the point (x, y). */
export function rotateAround(rad, x, y) {
    return mul(translate(x, y), mul(rotate(rad), translate(-x, -y)));
}

export function apply(m, p) {
    return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

export function invert(m) {
    const det = m[0] * m[3] - m[1] * m[2];
    if (!det) return [...IDENTITY];
    const a = m[3] / det, b = -m[1] / det, c = -m[2] / det, d = m[0] / det;
    return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** The rotation a matrix applies, in radians (it has no shear here, only turns, shifts and maybe a mirror). */
export function angleOf(m) {
    return Math.atan2(m[1], m[0]);
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const len = (v) => Math.hypot(v[0], v[1]);
const lerp = (a, b, t) => a + (b - a) * t;
const lerpPt = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t)];
const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/* ---- reading a rig ----------------------------------------------------------------------------------------------- */

const SAFE_FILE = /^[A-Za-z0-9][A-Za-z0-9 _.-]{0,120}\.(png|webp)$/i;
const HAND_SHAPE = /^[a-z0-9_-]{1,30}$/;

function point(v) {
    return Array.isArray(v) && v.length >= 2 && v.slice(0, 2).every(n => Number.isFinite(Number(n)))
        ? [Number(v[0]), Number(v[1])] : null;
}

/**
 * Reads a rig.json. Returns the cleaned rig, or null with the problems that stopped it. Unknown parts are dropped, a
 * missing optional part is fine, and every file must be a plain name in the rig folder (no paths).
 *
 * @param {any} raw
 * @returns {{ rig: object|null, problems: string[] }}
 */
export function readRig(raw) {
    const problems = [];
    if (!raw || typeof raw !== 'object') return { rig: null, problems: ['rig.json is not a JSON object.'] };
    const version = Number(raw.paperdoll ?? raw.worldkitRig);
    if (version !== RIG_VERSION) problems.push(`rig.json says version ${raw.paperdoll ?? raw.worldkitRig ?? 'none'}; this Paperdoll reads version ${RIG_VERSION}.`);
    const size = point(raw.size);
    if (!size || size[0] <= 0 || size[1] <= 0) problems.push('rig.json has no size [width, height].');

    const joints = {};
    for (const j of JOINTS) {
        const p = point(raw.joints?.[j]);
        if (p) joints[j] = p;
        else problems.push(`rig.json is missing the joint ${j}.`);
    }

    for (const j of EXTRA_JOINTS) {
        const p = point(raw.joints?.[j]);
        if (p) joints[j] = p;
    }

    const parts = [];
    const seen = new Set();
    for (const p of Array.isArray(raw.parts) ? raw.parts : []) {
        const name = partName(String(p?.name ?? ''));
        if (!PART_NAMES.includes(name) || seen.has(name)) continue;
        const spec = PARTS.find(x => x.name === name);
        if (spec.overlay) continue; // the face is drawn from the expression sprite, see raw.face
        const file = String(p?.file ?? '');
        if (!SAFE_FILE.test(file) || file.includes('..')) { problems.push(`Part ${name} has an unusable file name.`); continue; }
        const offset = point(p.offset) || [0, 0];
        const bone = BONE_NAMES.includes(p.bone) ? p.bone : spec.bone;
        seen.add(name);
        parts.push({ name, file, offset, bone });
    }
    for (const spec of PARTS) {
        if (!spec.optional && !spec.overlay && !seen.has(spec.name)) problems.push(`rig.json has no ${spec.name} part.`);
    }

    let face = null;
    const box = Array.isArray(raw.face?.box) && raw.face.box.length === 4 && raw.face.box.every(n => Number.isFinite(Number(n)))
        ? raw.face.box.map(Number) : null;
    if (box && box[2] > 0 && box[3] > 0) {
        const mask = String(raw.face?.mask ?? '');
        face = { box, mask: SAFE_FILE.test(mask) && !mask.includes('..') ? mask : '' };
    }

    if (!size || !JOINTS.every(k => joints[k]) || version !== RIG_VERSION) return { rig: null, problems };
    if (!parts.length) return { rig: null, problems: [...problems, 'rig.json has no usable parts.'] };

    // Hand shapes: other pictures of a hand (a fist, pointing...) to swap in. Each names a hand part and its file.
    const hands = {};
    for (const [rawShape, spec] of Object.entries(raw.hands && typeof raw.hands === 'object' ? raw.hands : {})) {
        const shape = String(rawShape).trim().toLowerCase();
        if (!HAND_SHAPE.test(shape)) { problems.push(`Hand shape "${rawShape}" needs a plain name.`); continue; }
        for (const [part, pic] of Object.entries(spec || {})) {
            if (part !== 'hand_R' && part !== 'hand_L') { problems.push(`Hand shape ${shape} names "${part}"; use hand_R or hand_L.`); continue; }
            if (!seen.has(part)) { problems.push(`Hand shape ${shape} needs the rig's own ${part} part first.`); continue; }
            const file = String(pic?.file ?? '');
            if (!SAFE_FILE.test(file) || file.includes('..')) { problems.push(`Hand shape ${shape} has an unusable file name.`); continue; }
            (hands[shape] ||= {})[part] = { file, offset: point(pic.offset) || [0, 0] };
        }
    }

    const facing = raw.facing === 'left' ? 'left' : raw.facing === 'front' ? 'front' : 'right';
    const order = partOrder(facing);
    const rig = {
        name: String(raw.name ?? '').slice(0, 80),
        size,
        facing,
        joints: { ...handTips(joints), hips: lerpPt(joints.hip_R, joints.hip_L, 0.5) },
        hands,
        parts: order.filter(n => n === 'face' || seen.has(n)).map(n => n === 'face' ? { name: 'face', bone: 'head', overlay: true } : parts.find(p => p.name === n)),
        face,
        anchors: {},
    };
    rig.anchors = restAnchors(rig, raw.anchors);
    rig.bones = restBones(rig);
    rig.fit = raw.fit === false ? {} : fitToStandard(rig);
    return { rig, problems };
}

/** The hand ends, where rig.json does not give them: on past the wrist in the forearm's direction. */
function handTips(joints) {
    const out = { ...joints };
    for (const s of ['R', 'L']) {
        if (out[`hand_tip_${s}`]) continue;
        const fore = sub(joints[`wrist_${s}`], joints[`elbow_${s}`]);
        out[`hand_tip_${s}`] = [joints[`wrist_${s}`][0] + fore[0] * 0.42, joints[`wrist_${s}`][1] + fore[1] * 0.42];
    }
    return out;
}

/** Each bone at rest: its pivot point, which way it points and how long it is. */
export function restBones(rig) {
    const out = {};
    for (const b of BONES) {
        const pivot = rig.joints[b.pivot];
        const tip = rig.joints[b.tip];
        const v = sub(tip, pivot);
        out[b.name] = { ...b, pivot, tip, angle: Math.atan2(v[1], v[0]), length: Math.max(1, len(v)) };
    }
    return out;
}

/**
 * The turns (degrees, per bone) that bring a rig's arms and legs to the standard pose, so a clip moves everyone the
 * same way whatever pose their picture was drawn in. A rig drawn in the standard pose gets turns near 0.
 */
export function fitToStandard(rig) {
    const std = STANDARD_POSES[rig.facing === 'front' ? 'front' : 'right'];
    // A rig facing left is the standard pose mirrored.
    const stdPt = (j) => rig.facing === 'left' ? [832 - std[j][0], std[j][1]] : std[j];
    const worldTurn = {};
    const out = {};
    for (const b of BONES) {
        let turn = b.parent ? worldTurn[b.parent] : 0; // a bone that is not fitted (a hand) just follows its parent
        if (FITTED_BONES.includes(b.name)) {
            const want = sub(stdPt(b.tip), stdPt(b.pivot));
            turn = wrapAngle(Math.atan2(want[1], want[0]) - rig.bones[b.name].angle);
        }
        worldTurn[b.name] = turn;
        const local = turn - (b.parent ? worldTurn[b.parent] : 0);
        if (Math.abs(local) > 1e-6) out[b.name] = local / DEG;
    }
    return out;
}

/** The named points at rest. A rig.json may give its own (from the prep step); the rest are worked out from joints. */
export function restAnchors(rig, given = {}) {
    const j = rig.joints;
    const up = sub(j.nose, j.neck);
    const out = {
        head_top: [j.nose[0] + up[0] * 0.9, j.nose[1] + up[1] * 1.6],
        waist: lerpPt(j.hips, j.neck, 0.3),
        palm_R: lerpPt(j.wrist_R, j.hand_tip_R, 0.5),
        palm_L: lerpPt(j.wrist_L, j.hand_tip_L, 0.5),
    };
    for (const [name, a] of Object.entries(ANCHORS)) {
        if (a.joint) out[name] = j[a.joint];
    }
    for (const [name, v] of Object.entries(given || {})) {
        const p = point(v);
        if (p && ANCHORS[name]) out[name] = p;
    }
    return out;
}

/* ---- posing ------------------------------------------------------------------------------------------------------ */

/**
 * Every bone's matrix for a set of channels: bone turns in degrees, plus root_x / root_y (fractions of the rig's
 * height, y up) and root_rot (degrees, the whole body's lean around the hips).
 *
 * @param {object} rig a rig from readRig
 * @param {Record<string, number>} ch
 * @returns {Record<string, number[]>}
 */
export function poseBones(rig, ch = {}) {
    const h = rig.size[1];
    const mats = {};
    for (const b of BONES) {
        const rest = rig.bones[b.name];
        const turn = ((Number(ch[b.name]) || 0) + (rig.fit?.[b.name] || 0)) * DEG;
        if (!b.parent) {
            const shift = translate((Number(ch.root_x) || 0) * h, -(Number(ch.root_y) || 0) * h);
            const lean = rotateAround((Number(ch.root_rot) || 0) * DEG, rest.pivot[0], rest.pivot[1]);
            mats[b.name] = mul(shift, mul(lean, rotateAround(turn, rest.pivot[0], rest.pivot[1])));
        } else {
            mats[b.name] = mul(mats[b.parent], rotateAround(turn, rest.pivot[0], rest.pivot[1]));
        }
    }
    return mats;
}

/** Where a named point is now, in the rig's own pixels. */
export function anchorAt(rig, mats, name) {
    const a = ANCHORS[name];
    const rest = rig.anchors[name];
    if (!a || !rest) return null;
    return apply(mats[a.bone], rest);
}

/**
 * Turns one arm so its hand reaches `target` (rig pixels), blended by `weight` with the arm's own pose. The elbow
 * bends the way it already bends in the pose, so an arm hanging by the side stays natural. Changes `ch` in place and
 * returns it.
 */
export function reach(rig, ch, hand, target, weight = 1) {
    const arm = ARMS[hand];
    if (!arm || !target || !(weight > 0)) return ch;
    const w = Math.min(1, weight);
    const mats = poseBones(rig, ch);
    const parent = mats[rig.bones[arm.upper].parent];
    const shoulder = apply(parent, rig.joints[arm.shoulder]);
    const elbowNow = apply(mats[arm.upper], rig.joints[arm.elbow]);
    const l1 = rig.bones[arm.upper].length;
    const l2 = rig.bones[arm.lower].length;
    const toT = sub(target, shoulder);
    const d = Math.min(l1 + l2 - 1e-3, Math.max(Math.abs(l1 - l2) + 1e-3, len(toT)));
    const base = Math.atan2(toT[1], toT[0]);
    const bend = Math.acos(Math.max(-1, Math.min(1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))));
    // Two ways to bend; keep the one whose elbow is nearer where the elbow is now.
    const options = [base + bend, base - bend].map(a => {
        const elbow = [shoulder[0] + Math.cos(a) * l1, shoulder[1] + Math.sin(a) * l1];
        return { a, elbow, miss: len(sub(elbow, elbowNow)) };
    }).sort((x, y) => x.miss - y.miss);
    const { a: upperWorld, elbow } = options[0];
    const tipDir = Math.atan2(target[1] - elbow[1], target[0] - elbow[0]);
    const parentTurn = angleOf(parent);
    const upperTurn = wrapAngle(upperWorld - rig.bones[arm.upper].angle - parentTurn);
    const lowerTurn = wrapAngle(tipDir - rig.bones[arm.lower].angle - parentTurn - upperTurn);
    const blend = (name, ik) => {
        const off = (rig.fit?.[name] || 0) * DEG;
        const fk = (Number(ch[name]) || 0) * DEG + off;
        ch[name] = (fk + wrapAngle(ik - fk) * w - off) / DEG;
    };
    blend(arm.upper, upperTurn);
    blend(arm.lower, lowerTurn);
    return ch;
}

/* ---- clips ------------------------------------------------------------------------------------------------------- */

const CLIP_CHANNELS = new Set([...BONE_NAMES, ...ROOT_CHANNELS, ...REACH_CHANNELS]);
const ROLES = ['solo', 'lead', 'follow'];
const TARGET = /^(self|partner)\.([a-z_A-Z]+)$/;
/** Where a part goes when two people share a canvas: behind the partner's body, over it, or back to its own place. */
export const LAYER_PLACES = ['behind_partner', 'over_partner', 'normal'];

/**
 * Reads a clip file. A clip has keys for one or more roles (solo, or lead and follow for two people); each key sets
 * some channels at a time in seconds, and channels ease smoothly from key to key.
 *
 * @returns {{ clip: object|null, problems: string[] }}
 */
export function readClip(raw) {
    const problems = [];
    if (!raw || typeof raw !== 'object') return { clip: null, problems: ['The clip is not a JSON object.'] };
    const name = String(raw.clip ?? raw.name ?? '').trim().toLowerCase();
    if (!/^[a-z0-9_-]{1,40}$/.test(name)) problems.push('The clip has no usable name.');
    const seconds = Number(raw.seconds);
    if (!(seconds > 0 && seconds <= 60)) problems.push('The clip needs seconds between 0 and 60.');
    const roles = {};
    for (const role of ROLES) {
        const keys = raw[role];
        if (!Array.isArray(keys)) continue;
        const clean = [];
        for (const k of keys) {
            const t = Number(k?.t);
            if (!Number.isFinite(t) || t < 0 || t > seconds) { problems.push(`A ${role} key has a time outside the clip.`); continue; }
            const values = {};
            let keyLayers = null;
            let order = null;
            let keyHands = null;
            for (const [c, v] of Object.entries(k)) {
                if (c === 't') continue;
                if (c === 'layers') {
                    if (role === 'solo') { problems.push('A solo key cannot set layers.'); continue; }
                    keyLayers = {};
                    for (const [rawPart, where] of Object.entries(v || {})) {
                        const part = partName(rawPart);
                        if (!PART_NAMES.includes(part)) { problems.push(`Unknown part "${part}" in a ${role} key's layers.`); continue; }
                        if (!LAYER_PLACES.includes(where)) { problems.push(`Layer "${where}" must be one of ${LAYER_PLACES.join(', ')}.`); continue; }
                        keyLayers[part] = where;
                    }
                    continue;
                }
                if (c === 'hands') {
                    keyHands = {};
                    for (const [hand, shape] of Object.entries(v || {})) {
                        if (hand !== 'hand_R' && hand !== 'hand_L') { problems.push(`Unknown hand "${hand}" in a ${role} key's hands.`); continue; }
                        const sh = String(shape).trim().toLowerCase();
                        if (!HAND_SHAPE.test(sh)) { problems.push(`Hand shape "${shape}" needs a plain name.`); continue; }
                        keyHands[hand] = sh;
                    }
                    continue;
                }
                if (c === 'order') {
                    if (role === 'solo') { problems.push('A solo key cannot set order.'); continue; }
                    if (v !== 'front' && v !== 'back') { problems.push(`order must be front or back, not "${v}".`); continue; }
                    order = v;
                    continue;
                }
                if (!CLIP_CHANNELS.has(c)) { problems.push(`Unknown channel "${c}" in ${role}.`); continue; }
                if (Number.isFinite(Number(v))) values[c] = Number(v);
            }
            clean.push({ t, values, ...(keyLayers ? { layers: keyLayers } : {}), ...(order ? { order } : {}), ...(keyHands ? { hands: keyHands } : {}) });
        }
        clean.sort((a, b) => a.t - b.t);
        if (clean.length) roles[role] = clean;
    }
    if (!Object.keys(roles).length) problems.push('The clip has no keys for solo, lead or follow.');
    const paired = Boolean(roles.lead || roles.follow);
    const targets = {};
    for (const role of ['solo', 'lead', 'follow']) {
        for (const [hand, where] of Object.entries(raw.targets?.[role] || {})) {
            if (!ARMS[hand]) { problems.push(`Unknown hand "${hand}" in targets.`); continue; }
            const m = TARGET.exec(String(where));
            if (!m || !ANCHORS[m[2]]) { problems.push(`Unknown target "${where}".`); continue; }
            if (m[1] === 'partner' && role === 'solo') { problems.push('A solo clip cannot reach a partner.'); continue; }
            (targets[role] ||= {})[hand] = { who: m[1], point: m[2] };
        }
    }
    const layers = {};
    for (const role of ['lead', 'follow']) {
        for (const [rawPart, where] of Object.entries(raw.layers?.[role] || {})) {
            const part = partName(rawPart);
            if (!PART_NAMES.includes(part)) { problems.push(`Unknown part "${part}" in layers.`); continue; }
            if (!LAYER_PLACES.includes(where)) { problems.push(`Layer "${where}" must be one of ${LAYER_PLACES.join(', ')}.`); continue; }
            (layers[role] ||= {})[part] = where;
        }
    }
    if (problems.some(p => /no usable name|needs seconds|no keys/.test(p))) return { clip: null, problems };
    const aliases = [name, ...(Array.isArray(raw.aliases) ? raw.aliases : [])]
        .map(a => String(a).trim().toLowerCase().replace(/\s+/g, '_')).filter(a => /^[a-z0-9_-]{1,40}$/.test(a));
    return {
        clip: {
            name, seconds, loop: raw.loop !== false, paired, roles, targets, layers,
            aliases: [...new Set(aliases)],
            idle: raw.idle !== false,
            repeat: Math.max(1, Math.min(20, Math.round(Number(raw.repeat) || 1))),
            title: String(raw.title ?? name).slice(0, 60),
        },
        problems,
    };
}

const ease = (u) => u * u * (3 - 2 * u);

/**
 * The bone turns that put a rig in the pose of some joints (from an OpenPose or DWPose file, or the openpose-editor):
 * each bone points the way it points there. Joints that are missing leave their bones out. Root shift is left alone;
 * the lean of the body goes into root_rot.
 *
 * @param {object} rig from readRig
 * @param {Record<string, number[]>} joints in any picture's pixels (only directions are used)
 * @returns {Record<string, number>} channels, degrees
 */
export function channelsFromJoints(rig, joints) {
    const j = { ...joints };
    if (j.hip_R && j.hip_L) j.hips = lerpPt(j.hip_R, j.hip_L, 0.5);
    const world = {}; // radians each bone has to turn from its rest direction, in the picture
    const out = {};
    for (const b of BONES) {
        const parentWorld = b.parent ? world[b.parent] ?? 0 : 0;
        const a = j[b.pivot], t = j[b.tip];
        const rest = rig.bones[b.name];
        const v = a && t ? sub(t, a) : null;
        if (!v || len(v) < 1e-6) {
            world[b.name] = b.name === 'root' ? 0 : parentWorld + (rig.fit?.[b.name] || 0) * DEG;
            continue;
        }
        const turn = wrapAngle(Math.atan2(v[1], v[0]) - rest.angle);
        world[b.name] = turn;
        // The whole body leans with the line from the hips to the neck (root_rot); the body bone then stays straight.
        if (b.name === 'root') { out.root_rot = Math.round(turn / DEG * 10) / 10; continue; }
        const local = wrapAngle(turn - parentWorld);
        out[b.name] = Math.round((local / DEG - (rig.fit?.[b.name] || 0)) * 10) / 10;
    }
    return out;
}

/**
 * Joints from a pose file, whichever editor wrote it: OpenPose / DWPose JSON ({ people: [{ pose_keypoints_2d }] },
 * maybe a list of frames, maybe 0 to 1) or the sd-webui openpose-editor's { width, height, keypoints: [[x, y], ...] }.
 * Missing points (confidence 0) are left out.
 */
export function readPoseFile(json) {
    const frame = Array.isArray(json) ? json[0] : json;
    const names = ['nose', 'neck', 'shoulder_R', 'elbow_R', 'wrist_R', 'shoulder_L', 'elbow_L', 'wrist_L', 'hip_R', 'knee_R', 'ankle_R', 'hip_L', 'knee_L', 'ankle_L'];
    const out = {};
    if (Array.isArray(frame?.keypoints)) {
        names.forEach((n, i) => { const p = point(frame.keypoints[i]); if (p && (p[0] || p[1])) out[n] = p; });
        return out;
    }
    const flat = frame?.people?.[0]?.pose_keypoints_2d;
    if (!Array.isArray(flat)) return out;
    const w = Number(frame.canvas_width) || 1, h = Number(frame.canvas_height) || 1;
    const normalized = Math.max(...flat.filter((_, i) => i % 3 !== 2)) <= 1.5;
    names.forEach((n, i) => {
        const [x, y, c] = flat.slice(i * 3, i * 3 + 3).map(Number);
        if (!(c > 0) || !Number.isFinite(x) || !Number.isFinite(y)) return;
        out[n] = normalized ? [x * w, y * h] : [x, y];
    });
    return out;
}

/** One channel's value at time t from the keys that set it. */
function channelAt(keys, channel, t, seconds, loop) {
    const set = keys.filter(k => channel in k.values);
    if (!set.length) return undefined;
    if (set.length === 1) return set[0].values[channel];
    const first = set[0], last = set[set.length - 1];
    if (t <= first.t) {
        if (!loop) return first.values[channel];
        const span = seconds - last.t + first.t;
        const u = span > 0 ? (t + seconds - last.t) / span : 1;
        return lerp(last.values[channel], first.values[channel], ease(Math.min(1, Math.max(0, u))));
    }
    if (t >= last.t) {
        if (!loop) return last.values[channel];
        const span = seconds - last.t + first.t;
        const u = span > 0 ? (t - last.t) / span : 1;
        return lerp(last.values[channel], first.values[channel], ease(Math.min(1, Math.max(0, u))));
    }
    for (let i = 0; i < set.length - 1; i++) {
        const a = set[i], b = set[i + 1];
        if (t >= a.t && t <= b.t) {
            const u = b.t > a.t ? (t - a.t) / (b.t - a.t) : 1;
            return lerp(a.values[channel], b.values[channel], ease(u));
        }
    }
    return last.values[channel];
}

/**
 * The channels of a clip for one role at `elapsed` seconds since it started. A looping clip wraps; a clip that does
 * not loop holds its last key. `done` says a non-looping clip (or a looping one played `repeat` times) has finished.
 */
export function sampleClip(clip, role, elapsed) {
    const keys = clip?.roles?.[role];
    if (!keys) return { channels: {}, hands: {}, done: true };
    const total = clip.loop ? clip.seconds * clip.repeat : clip.seconds;
    const t = clip.loop ? ((elapsed % clip.seconds) + clip.seconds) % clip.seconds : Math.min(elapsed, clip.seconds);
    const channels = {};
    for (const c of CLIP_CHANNELS) {
        const v = channelAt(keys, c, t, clip.seconds, clip.loop);
        if (v !== undefined) channels[c] = v;
    }
    // Layers and order switch at their key (no easing): the clip's own layers, then each key's up to now. In a loop,
    // the time before the first such key carries the last key's setting from the lap before.
    const layers = { ...(clip.layers?.[role] || {}) };
    let order = null;
    const hands = {};
    const steps = keys.filter(k => k.layers || k.order || k.hands);
    const upTo = steps.filter(k => k.t <= t);
    const from = clip.loop && steps.length && !steps.some(k => k.t === 0 && k.t <= t) ? [steps[steps.length - 1], ...upTo] : upTo;
    for (const k of from) {
        if (k.layers) Object.assign(layers, k.layers);
        if (k.order) order = k.order;
        if (k.hands) Object.assign(hands, k.hands);
    }
    for (const [part, where] of Object.entries(layers)) if (where === 'normal') delete layers[part];
    for (const [hand, shape] of Object.entries(hands)) if (shape === 'normal') delete hands[hand];
    return { channels, layers, order, hands, done: elapsed >= total };
}

/** A clip that answers to a name: its own name or one of its aliases ("hug" finds side_hug). */
export function findClip(clips, name, { paired } = {}) {
    const key = String(name ?? '').trim().toLowerCase().replace(/\s+/g, '_');
    if (!key) return null;
    for (const c of clips || []) {
        if (paired === true && !(c.roles.lead && c.roles.follow)) continue;
        if (paired === false && !c.roles.solo) continue;
        if (c.aliases.includes(key)) return c;
    }
    return null;
}

/**
 * Gentle motion while nothing else plays: breathing, a little sway and a slow head tilt. `seed` keeps two people
 * from breathing in step.
 */
export function idleChannels(seconds, strength = 1, seed = 0) {
    if (!(strength > 0)) return {};
    const t = seconds + seed * 1.7;
    const s = Math.min(2, strength);
    const breath = Math.sin(t * Math.PI * 2 / 4.2);
    return {
        root_y: 0.0025 * s * (breath + 1) / 2,
        torso: 0.6 * s * Math.sin(t * Math.PI * 2 / 6.5),
        head: 1.4 * s * Math.sin(t * Math.PI * 2 / 7.3 + 1.1),
        upper_arm_R: 1.2 * s * breath,
        upper_arm_L: -1.2 * s * breath,
        forearm_R: 0.8 * s * Math.sin(t * Math.PI * 2 / 5.1),
        forearm_L: -0.8 * s * Math.sin(t * Math.PI * 2 / 5.6),
    };
}

/** Adds channel sets together (an idle under a clip). */
export function addChannels(...sets) {
    const out = {};
    for (const s of sets) for (const [k, v] of Object.entries(s || {})) out[k] = (out[k] || 0) + v;
    return out;
}

/**
 * Fades from one set of channels to another (blending a clip in or out over `u` from 0 to 1).
 */
export function mixChannels(a, b, u) {
    const out = {};
    const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const k of keys) out[k] = lerp(Number(a?.[k]) || 0, Number(b?.[k]) || 0, u);
    return out;
}

/* ---- drawing order for two on one canvas ------------------------------------------------------------------------- */

/**
 * The draw list for one canvas: the person behind first, then the one in front, with the parts a clip moves across
 * the partner (an arm behind the partner's back, a hand over their shoulder) pulled out of order.
 *
 * @param {{ key: string, parts: string[], layers?: Record<string, string> }[]} people back to front
 * @returns {{ key: string, part: string }[]}
 */
export function pairDrawOrder(people) {
    if (people.length < 2) return (people[0]?.parts || []).map(part => ({ key: people[0].key, part }));
    const [back, front] = people;
    const of = (p, where) => p.parts.filter(part => p.layers?.[part] === where);
    const rest = (p) => p.parts.filter(part => !p.layers?.[part]);
    return [
        ...of(front, 'behind_partner').map(part => ({ key: front.key, part })),
        ...rest(back).map(part => ({ key: back.key, part })),
        ...of(back, 'behind_partner').map(part => ({ key: back.key, part })),
        ...rest(front).map(part => ({ key: front.key, part })),
        ...of(back, 'over_partner').map(part => ({ key: back.key, part })),
        ...of(front, 'over_partner').map(part => ({ key: front.key, part })),
    ];
}

/* ---- where a puppet stands on a canvas --------------------------------------------------------------------------- */

/**
 * The matrix from a rig's pixels to a canvas: the rig scaled to fit a box (bottom-centred, like WorldKit's sprite
 * pictures), mirrored when asked.
 *
 * @param {object} rig
 * @param {{ x: number, y: number, width: number, height: number }} box the person's spot on the canvas, in canvas pixels
 * @param {boolean} mirror
 */
export function placeMatrix(rig, box, mirror = false) {
    const [w, h] = rig.size;
    const s = Math.min(box.width / w, box.height / h);
    const cx = box.x + box.width / 2;
    const by = box.y + box.height;
    return mul(translate(cx, by), mul(scale(mirror ? -s : s, s), translate(-w / 2, -h)));
}
