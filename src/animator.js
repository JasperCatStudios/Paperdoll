/**
 * The Paperdoll animator (animator.html): rig a character, test the rig, pose it on a timeline and save the clip.
 * Opened from SillyTavern (Paperdoll's settings > Open the animator) it can load rigs from sprite folders and send a
 * finished clip straight to Paperdoll; opened on its own it works with files.
 *
 * Posing is direct: point at the body to see its parts, click one and drag. A forearm or hand pulls the whole arm
 * (the elbow bends to follow); anything else turns at its joint. Shift+drag moves the whole body.
 */

import { readRig, poseBones, mul, apply, invert, sampleClip, placeMatrix, reach, channelsFromJoints, readPoseFile } from './rig-core.js';
import { BONE_NAMES, ROOT_CHANNELS, REACH_CHANNELS, ARMS, ANCHORS, PART_NAMES, PART_LABELS, BONE_LABELS, LOWER_ARM_ALONE } from './rig-spec.js';
import { Puppet, poseScene, drawScene } from './scene.js';
import { rigFor } from './loader.js';
import {
    newClip, kindOf, setKind, keysOf, keyIndexAt, setChannel, addKey, deleteKey, setLayer, setOrder, setTarget, setHand,
    setSeconds, cleanClip, compile,
} from './clip-edit.js';
import { removeBackground, buildRig, standardJoints, jointsFromPose, moveJoint, guessFacing, LABELS, paintLabels, splitHair, handShape } from './cutout.js';
import { TEST_POSES } from './rig-test.js';
import { makeZip } from './zip.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const CHANNELS = [...BONE_NAMES.filter(b => b !== 'root'), ...ROOT_CHANNELS, ...REACH_CHANNELS];
const CHANNEL_LABELS = {
    ...BONE_LABELS,
    root_x: 'Move sideways (× height)', root_y: 'Move up (× height)', root_rot: 'Lean whole body',
    reach_hand_R: 'Right hand reaches (0 to 1)', reach_hand_L: 'Left hand reaches (0 to 1)',
};
const HAND_LABEL = { hand_R: 'right hand', hand_L: 'left hand' };
/** The parts that pull the arm when dragged (the elbow follows): the hands, or the forearms of a rig whose hands are on them. */
const hasHands = (rig) => rig.parts.some(p => p.name === 'hand_R' || p.name === 'hand_L');
const pullOf = (rig, part) => (hasHands(rig) ? { hand_R: 'hand_R', hand_L: 'hand_L' } : { arm_R_lower: 'hand_R', arm_L_lower: 'hand_L' })[part];
const partLabel = (rig, part) => (rig && hasHands(rig) && LOWER_ARM_ALONE[part]) || PART_LABELS[part] || part;

const state = {
    people: [null, null], // { puppet, source }
    raw: newClip('solo'),
    compiled: null,
    problems: [],
    role: 'solo',
    time: 0,
    playing: false,
    bone: 'upper_arm_L',
    selectedPart: '',
    hover: null, // { i, part }
    idle: false,
    gap: 0.55,
    undo: [],
    redo: [],
    test: null, // { start } while the rig test plays
    trace: null, // a picture shown behind the person being posed
};

/* ---- messages -------------------------------------------------------------------------------------------------------- */

let msgTimer = 0;
function say(text, error = false) {
    const el = $('#msg');
    el.textContent = text;
    el.classList.toggle('err', error);
    clearTimeout(msgTimer);
    if (!error) msgTimer = setTimeout(() => { el.textContent = ''; }, 6000);
}

function hint(text) {
    $('#hint').textContent = text;
}

/* ---- the clip, with undo and redo ------------------------------------------------------------------------------------ */

function remember() {
    state.undo.push(JSON.stringify(state.raw));
    if (state.undo.length > 200) state.undo.shift();
    state.redo = [];
}

function setRaw(raw) {
    remember();
    state.raw = raw;
    recompile();
}

function undo() {
    const prev = state.undo.pop();
    if (!prev) { say('Nothing to undo.'); return; }
    state.redo.push(JSON.stringify(state.raw));
    state.raw = JSON.parse(prev);
    recompile();
    say('Undone.');
}

function redo() {
    const next = state.redo.pop();
    if (!next) { say('Nothing to redo.'); return; }
    state.undo.push(JSON.stringify(state.raw));
    state.raw = JSON.parse(next);
    recompile();
    say('Redone.');
}

function recompile() {
    const { clip, problems } = compile(state.raw);
    state.compiled = clip;
    state.problems = problems;
    if (problems.length) say(problems[0], true);
    const kind = kindOf(state.raw) === 'solo' ? 'solo' : 'pair';
    if (kind === 'solo' && state.role !== 'solo') state.role = 'solo';
    if (kind === 'pair' && state.role === 'solo') state.role = 'lead';
    state.time = Math.min(state.time, state.raw.seconds);
    renderPanels();
}

function sampled(role = state.role) {
    if (!state.compiled) return { channels: {}, layers: {}, order: null, hands: {} };
    return sampleClip(state.compiled, role, Math.min(state.time, state.compiled.seconds - 1e-4));
}

/* ---- characters ----------------------------------------------------------------------------------------------------- */

function personFor(role) {
    return role === 'follow' ? 1 : 0;
}

function setPerson(i, loaded, source) {
    const puppet = new Puppet(loaded.rig, loaded.images, { seed: i * 3 });
    puppet.fade = 0;
    puppet.autoStop = false;
    state.people[i] = { puppet, source };
    const box = $(`.who[data-who="${i}"]`);
    $('.who-src', box).textContent = source;
    if (i === 0 && (!state.people[1] || state.people[1].copy)) { setPerson(1, loaded, `${source} (copy)`); state.people[1].copy = true; }
    renderPanels();
}

async function loadFromUrl(i, base, source) {
    const loaded = await rigFor(base);
    if (!loaded?.rig) { say(`No usable rig at ${base}${loaded?.problems?.length ? `: ${loaded.problems[0]}` : ''}`, true); return; }
    setPerson(i, loaded, source);
    say(`Loaded ${loaded.rig.name || source}.`);
}

async function loadFromFolder(i, files) {
    const byName = new Map([...files].map(f => [f.name, f]));
    const rigFile = byName.get('rig.json');
    if (!rigFile) { say('That folder has no rig.json. Pick the rig folder itself.', true); return; }
    let raw;
    try { raw = JSON.parse(await rigFile.text()); } catch { say('rig.json could not be read.', true); return; }
    const { rig, problems } = readRig(raw);
    if (!rig) { say(problems[0] || 'rig.json could not be used.', true); return; }
    const images = {};
    for (const p of rig.parts) {
        if (p.overlay) continue;
        const f = byName.get(p.file) || byName.get(Object.entries(raw.parts || []).map(([, x]) => x).find(x => x.name === p.name)?.file);
        if (!f) { say(`The folder is missing ${p.file}.`, true); continue; }
        images[p.name] = await createImageBitmap(f);
    }
    setPerson(i, { rig, images, mask: null }, rigFile.webkitRelativePath?.split('/')[0] || 'rig folder');
    say(`Loaded ${rig.name || 'the rig'}${problems.length ? ` (${problems[0]})` : ''}.`);
}

/* ---- drawing -------------------------------------------------------------------------------------------------------- */

const canvas = $('#stage');
const ctx = canvas.getContext('2d');
let view = { entries: [], posed: [], k: 1 };

function layout() {
    const k = Math.min(2, window.devicePixelRatio || 1);
    const w = canvas.clientWidth, h = canvas.clientHeight;
    if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); }
    const pair = kindOf(state.raw) !== 'solo' && !state.test;
    const bh = canvas.height * 0.84;
    const a = state.people[0]?.puppet;
    if (!a) return { entries: [], k };
    const bw = bh * a.rig.size[0] / a.rig.size[1];
    const cx = canvas.width / 2, top = canvas.height - bh - canvas.height * 0.04;
    const entries = [];
    if (!pair) {
        const who = state.test ? state.people[personFor(state.role)]?.puppet || a : a;
        entries.push({ puppet: who, box: { x: cx - bw / 2, y: top, width: bw, height: bh }, mirror: who.rig.facing === 'left' });
    } else {
        const b = state.people[1]?.puppet || a;
        entries.push({ puppet: a, box: { x: cx - bw * (0.5 + state.gap / 2), y: top, width: bw, height: bh }, mirror: a.rig.facing === 'left', partner: 1 });
        entries.push({ puppet: b, box: { x: cx - bw * (0.5 - state.gap / 2), y: top, width: bw, height: bh }, mirror: b.rig.facing !== 'left', partner: 0 });
    }
    return { entries, k };
}

/** A part picture filled with one colour, for highlights. */
const tintCache = new WeakMap();
function tinted(img, color) {
    let byColor = tintCache.get(img);
    if (!byColor) { byColor = new Map(); tintCache.set(img, byColor); }
    let c = byColor.get(color);
    if (!c) {
        c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        g.globalCompositeOperation = 'source-in';
        g.fillStyle = color;
        g.fillRect(0, 0, c.width, c.height);
        byColor.set(color, c);
    }
    return c;
}

function highlight(i, partName, color, alpha) {
    const e = view.entries[i], posed = view.posed[i];
    const part = e?.puppet.rig.parts.find(p => p.name === partName);
    const img = part && e.puppet.images[part.name];
    if (!img) return;
    const m = mul(posed.place, posed.mats[part.bone]);
    ctx.save();
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    ctx.globalAlpha = alpha;
    ctx.drawImage(tinted(img, color), part.offset[0], part.offset[1]);
    ctx.restore();
}

function frame() {
    const { entries, k } = layout();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!entries.length) { requestAnimationFrame(tick); return; }
    let posed;
    if (state.test) {
        const i = Math.floor((performance.now() / 1000 - state.test.start) / 1.4);
        if (i >= TEST_POSES.length) { state.test = null; hint('Rig test done. Pose sheet shows every pose at once.'); requestAnimationFrame(tick); return; }
        const pose = TEST_POSES[i];
        hint(`Rig test ${i + 1} of ${TEST_POSES.length}: ${pose.title}`);
        const e = entries[0];
        posed = [{ place: placeMatrix(e.puppet.rig, e.box, e.mirror), mats: poseBones(e.puppet.rig, pose.ch), channels: pose.ch }];
        e.puppet.clip = null;
        e.puppet.layers = null;
        e.puppet.order = null;
        e.puppet.hands = null;
    } else {
        const roles = entries.length === 2 ? ['lead', 'follow'] : ['solo'];
        entries.forEach((e, i) => {
            const p = e.puppet;
            p.clip = state.compiled;
            p.role = roles[i];
            p.started = 0;
            p.ending = null;
        });
        const t = Math.min(state.time, (state.compiled?.seconds || 1) - 1e-4);
        posed = poseScene(entries, t, { idle: state.idle ? 1 : 0 });
    }
    if (state.trace && !state.test) {
        // The traced picture fills the box of the person being posed, feet to feet.
        const e = entries[entries.length === 2 ? personFor(state.role) : 0];
        const t = state.trace, s = e.box.height / t.height;
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.globalAlpha = 0.4;
        ctx.drawImage(t, e.box.x + e.box.width / 2 - t.width * s / 2, e.box.y, t.width * s, t.height * s);
        ctx.globalAlpha = 1;
    }
    drawScene(ctx, entries, posed, entries.length === 2 ? [1, 0] : [0]);
    view = { entries, posed, k };
    if (state.test) { requestAnimationFrame(tick); return; }

    const ei = entries.length === 2 ? personFor(state.role) : 0;
    if (state.hover && !(state.hover.i === ei && state.hover.part === state.selectedPart)) highlight(state.hover.i, state.hover.part, '#ffffff', 0.28);
    if (state.selectedPart) highlight(ei, state.selectedPart, '#4a8fe0', 0.38);
    // The picked joint: a ring to show where it turns.
    const e = entries[ei];
    const rest = e.puppet.rig.bones[state.bone];
    if (rest && posed[ei]) {
        const m = mul(posed[ei].place, posed[ei].mats[state.bone]);
        const a = apply(m, rest.pivot);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.strokeStyle = '#7ab4ff'; ctx.lineWidth = 2.5 * k;
        ctx.beginPath(); ctx.arc(a[0], a[1], 10 * k, 0, Math.PI * 2); ctx.stroke();
        ctx.fillStyle = '#7ab4ff';
        ctx.beginPath(); ctx.arc(a[0], a[1], 3 * k, 0, Math.PI * 2); ctx.fill();
    }
    requestAnimationFrame(tick);
}

let last = performance.now();
function tick(now) {
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (state.playing && state.compiled) {
        state.time += dt;
        if (state.time >= state.compiled.seconds) {
            if (state.compiled.loop) state.time %= state.compiled.seconds;
            else { state.time = state.compiled.seconds; state.playing = false; $('#btn-play').textContent = '▶'; }
        }
        showTime();
    }
    frame();
}

/* ---- pointing, picking and dragging on the stage --------------------------------------------------------------------- */

const alphaCache = new WeakMap();
function alphaOf(img) {
    let a = alphaCache.get(img);
    if (!a) {
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        a = { w: img.width, h: img.height, data: g.getImageData(0, 0, img.width, img.height).data };
        alphaCache.set(img, a);
    }
    return a;
}

/** The part of person i under a point, top part first. */
function hitPart(i, x, y) {
    const e = view.entries[i], posed = view.posed[i];
    if (!e || !posed) return null;
    for (const part of [...e.puppet.rig.parts].reverse()) {
        if (part.overlay) continue;
        const img = e.puppet.images[part.name];
        if (!img) continue;
        const local = apply(invert(mul(posed.place, posed.mats[part.bone])), [x, y]);
        const px = Math.floor(local[0] - part.offset[0]), py = Math.floor(local[1] - part.offset[1]);
        const a = alphaOf(img);
        if (px < 0 || py < 0 || px >= a.w || py >= a.h) continue;
        if (a.data[(py * a.w + px) * 4 + 3] > 20) return part;
    }
    return null;
}

/** The part under the pointer on either person: the edited person first. */
function hitAny(x, y) {
    const first = view.entries.length === 2 ? personFor(state.role) : 0;
    for (const i of view.entries.length === 2 ? [first, 1 - first] : [0]) {
        const part = hitPart(i, x, y);
        if (part) return { i, part };
    }
    return null;
}

function canvasPoint(ev) {
    const r = canvas.getBoundingClientRect();
    return [(ev.clientX - r.left) * view.k, (ev.clientY - r.top) * view.k, ev.clientX - r.left, ev.clientY - r.top];
}

function partHint(rig, part) {
    const name = partLabel(rig, part.name);
    if (pullOf(rig, part.name)) return `${name}: drag to move the arm${part.bone.startsWith('hand') ? ', Alt+drag to turn the wrist' : ''}`;
    if (part.bone === 'root') return `${name}: Shift+drag to move the body`;
    return `${name}: drag to turn at the ${part.bone === 'head' ? 'neck' : part.bone === 'torso' ? 'hips' : part.bone.startsWith('upper_arm') ? 'shoulder' : part.bone.startsWith('thigh') ? 'hip' : part.bone.startsWith('forearm') ? 'elbow' : part.bone.startsWith('hand') ? 'wrist' : 'joint'}`;
}

function clipChannelsNow() {
    const ch = { ...sampled().channels };
    for (const c of Object.keys(ch)) if (c.startsWith('reach_')) delete ch[c];
    return ch;
}

let drag = null;
const tip = $('#tip');

canvas.addEventListener('pointermove', (ev) => {
    const [x, y, cssX, cssY] = canvasPoint(ev);
    if (!drag) {
        if (state.test || !view.entries.length) return;
        const hit = hitAny(x, y);
        state.hover = hit ? { i: hit.i, part: hit.part.name } : null;
        canvas.style.cursor = hit ? 'grab' : 'default';
        if (hit) { tip.hidden = false; tip.textContent = partHint(view.entries[hit.i].puppet.rig, hit.part); tip.style.left = `${cssX}px`; tip.style.top = `${cssY}px`; }
        else tip.hidden = true;
        return;
    }
    const e = view.entries[drag.i];
    if (drag.kind === 'turn') {
        let d = (Math.atan2(y - drag.pivot[1], x - drag.pivot[0]) - drag.a0) * 180 / Math.PI;
        d = ((d + 540) % 360) - 180;
        if (drag.mirror) d = -d;
        state.raw = setChannel(state.raw, state.role, state.time, drag.bone, drag.v0 + d);
    } else if (drag.kind === 'pull') {
        const target = apply(invert(drag.place), [x - drag.grab[0], y - drag.grab[1]]);
        const ch = reach(e.puppet.rig, { ...drag.ch }, drag.hand, target, 1);
        const arm = ARMS[drag.hand];
        state.raw = setChannel(state.raw, state.role, state.time, arm.upper, ch[arm.upper]);
        state.raw = setChannel(state.raw, state.role, state.time, arm.lower, ch[arm.lower]);
    } else {
        const dx = (x - drag.x0) / drag.scale * (drag.mirror ? -1 : 1);
        const dy = -(y - drag.y0) / drag.scale;
        state.raw = setChannel(state.raw, state.role, state.time, 'root_x', drag.rx + dx);
        state.raw = setChannel(state.raw, state.role, state.time, 'root_y', drag.ry + dy);
    }
    state.compiled = compile(state.raw).clip;
    tip.style.left = `${cssX}px`; tip.style.top = `${cssY}px`;
    renderChannels();
});

canvas.addEventListener('pointerdown', (ev) => {
    if (!view.entries.length || !state.compiled || state.test) return;
    const [x, y] = canvasPoint(ev);
    const hit = hitAny(x, y);
    if (!hit && !ev.shiftKey) {
        state.selectedPart = '';
        hint('Nothing there. Click a body part to pick it, then drag.');
        renderChannels();
        return;
    }
    let i = view.entries.length === 2 ? personFor(state.role) : 0;
    if (hit && hit.i !== i) { state.role = hit.i === 1 ? 'follow' : 'lead'; i = hit.i; renderPanels(); }
    const e = view.entries[i];
    const posed = view.posed[i];
    const ch = clipChannelsNow();
    remember();
    if (ev.shiftKey) {
        drag = { kind: 'move', i, x0: x, y0: y, rx: ch.root_x || 0, ry: ch.root_y || 0, scale: e.box.height, mirror: e.mirror };
        hint('Moving the whole body.');
    } else {
        const part = hit.part;
        state.selectedPart = part.name;
        state.bone = part.bone === 'root' ? 'torso' : part.bone;
        const pull = ev.altKey ? null : pullOf(e.puppet.rig, part.name);
        if (pull) {
            const hand = pull;
            const wrist = apply(mul(posed.place, posed.mats[ARMS[hand].lower]), e.puppet.rig.joints[ARMS[hand].wrist]);
            drag = { kind: 'pull', i, hand, ch, place: posed.place, grab: [x - wrist[0], y - wrist[1]] };
            hint(`Moving the ${HAND_LABEL[hand]}: the elbow follows. Let go to keep the pose.`);
        } else {
            const rest = e.puppet.rig.bones[state.bone];
            const pivot = apply(mul(posed.place, posed.mats[state.bone]), rest.pivot);
            drag = { kind: 'turn', i, bone: state.bone, pivot, a0: Math.atan2(y - pivot[1], x - pivot[0]), v0: ch[state.bone] || 0, mirror: e.mirror };
            hint(`Turning the ${(BONE_LABELS[state.bone] || state.bone).toLowerCase()} around its joint.`);
        }
    }
    canvas.setPointerCapture?.(ev.pointerId);
    canvas.style.cursor = 'grabbing';
    renderChannels();
});

const endDrag = () => {
    if (!drag) return;
    drag = null;
    canvas.style.cursor = 'grab';
    hint(`Saved in the key at ${state.time.toFixed(2)} s. Click another part, or move the time to pose the next key.`);
    recompile();
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);
canvas.addEventListener('pointerleave', () => { if (!drag) { state.hover = null; tip.hidden = true; } });

/* ---- panels --------------------------------------------------------------------------------------------------------- */

function renderPanels() {
    const raw = state.raw;
    const kind = kindOf(raw) === 'solo' ? 'solo' : 'pair';
    $('#clip-name').value = raw.clip || '';
    $('#clip-title').value = raw.title || '';
    $('#clip-aliases').value = (raw.aliases || []).join(', ');
    $('#clip-seconds').value = raw.seconds;
    $('#clip-repeat').value = raw.repeat || 1;
    $('#clip-loop').checked = raw.loop !== false;
    $('#clip-idle').checked = raw.idle !== false;
    $$('input[name="kind"]').forEach(r => { r.checked = r.value === kind; });
    $$('input[name="role"]').forEach(r => {
        r.checked = r.value === state.role;
        r.disabled = kind === 'solo' ? r.value !== 'solo' : r.value === 'solo';
    });
    $('#rng-time').max = String(raw.seconds);
    $$('.who').forEach(el => { el.style.display = el.dataset.who === '1' && kind === 'solo' ? 'none' : ''; });
    renderTargets(kind);
    renderChannels();
    renderHands();
    renderLayers(kind);
    renderKeys();
    showTime();
}

/** Hand shapes from this key on: the rig's other hand pictures (a fist, pointing...), made with the hand-pose workflow. */
function renderHands() {
    const host = $('#hands');
    host.innerHTML = '';
    const rig = (state.people[personFor(state.role)] || state.people[0])?.puppet.rig;
    const shapes = Object.keys(rig?.hands || {});
    if (!rig || !hasHands(rig)) return;
    const i = keyIndexAt(state.raw, state.role, state.time);
    const key = i >= 0 ? keysOf(state.raw, state.role)[i] : null;
    const now = sampled().hands || {};
    const h = document.createElement('h3');
    h.textContent = 'Hand shapes';
    host.append(h);
    if (!shapes.length) {
        const p = document.createElement('p');
        p.className = 'small';
        p.textContent = 'This rig has only the hands in its picture. Add more in Rig a picture > Hand shape (made with the hand-pose workflow).';
        host.append(p);
        return;
    }
    for (const hand of ['hand_R', 'hand_L']) {
        if (!rig.parts.some(p => p.name === hand)) continue;
        const row = document.createElement('div');
        row.className = 'layer';
        const name = document.createElement('span');
        name.textContent = PART_LABELS[hand];
        const sel = document.createElement('select');
        sel.dataset.hand = hand;
        const current = now[hand] || 'as drawn';
        for (const [v, t] of [['', `(${current})`], ['normal', 'as drawn'], ...shapes.filter(x => rig.hands[x][hand]).map(x => [x, x.replace(/_/g, ' ')])]) sel.append(new Option(t, v));
        sel.value = key?.hands?.[hand] || '';
        sel.addEventListener('change', () => setRaw(setHand(state.raw, state.role, state.time, hand, sel.value)));
        row.append(name, sel);
        host.append(row);
    }
}

function renderTargets(kind) {
    const host = $('#targets');
    host.innerHTML = '<h3>Hands reach for</h3>';
    const roles = kind === 'solo' ? ['solo'] : ['lead', 'follow'];
    const points = Object.keys(ANCHORS);
    const say_ = (p) => p.replace(/_R$/, ' (right)').replace(/_L$/, ' (left)').replace(/_/g, ' ');
    for (const role of roles) {
        for (const hand of Object.keys(ARMS)) {
            const lab = document.createElement('label');
            lab.textContent = `${role === 'solo' ? '' : role === 'lead' ? 'Lead: ' : 'Partner: '}${HAND_LABEL[hand]} `;
            const sel = document.createElement('select');
            const opts = [['', 'nothing'], ...points.map(p => [`self.${p}`, `own ${say_(p)}`])];
            if (role !== 'solo') opts.push(...points.map(p => [`partner.${p}`, `partner's ${say_(p)}`]));
            for (const [v, t] of opts) sel.append(new Option(t, v));
            sel.value = state.raw.targets?.[role]?.[hand] || '';
            sel.addEventListener('change', () => setRaw(setTarget(state.raw, role, hand, sel.value)));
            lab.append(sel);
            host.append(lab);
        }
    }
    const note = document.createElement('p');
    note.className = 'small';
    note.textContent = 'How strongly each hand reaches is set in the keys (the "hand reaches" rows), 0 to 1.';
    host.append(note);
}

function renderChannels() {
    const host = $('#channels');
    const i = keyIndexAt(state.raw, state.role, state.time);
    const key = i >= 0 ? keysOf(state.raw, state.role)[i] : null;
    $('#key-title').textContent = key ? `Key at ${Number(key.t).toFixed(2)} s` : `No key at ${state.time.toFixed(2)} s (a change adds one)`;
    const now = sampled().channels;
    const focused = document.activeElement?.dataset?.chan;
    host.innerHTML = '';
    for (const c of CHANNELS) {
        const row = document.createElement('div');
        const set = Boolean(key && c in key);
        row.className = `chan${c === state.bone ? ' sel' : ''}${set ? '' : ' unset'}`;
        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = set;
        box.title = set ? 'Set in this key: untick to clear' : 'Tick to set it here';
        box.addEventListener('change', () => setRaw(setChannel(state.raw, state.role, state.time, c, box.checked ? (now[c] ?? 0) : null)));
        const name = document.createElement('span');
        name.className = 'name';
        name.textContent = CHANNEL_LABELS[c] || c;
        if (BONE_NAMES.includes(c)) name.addEventListener('click', () => { state.bone = c; state.selectedPart = ''; renderChannels(); });
        const num = document.createElement('input');
        num.type = 'number';
        num.dataset.chan = c;
        num.step = c.startsWith('reach') ? '0.05' : c === 'root_x' || c === 'root_y' ? '0.005' : '1';
        num.value = String(Math.round((set ? key[c] : (now[c] ?? 0)) * 1000) / 1000);
        num.addEventListener('change', () => setRaw(setChannel(state.raw, state.role, state.time, c, Number(num.value))));
        row.append(box, name, num);
        host.append(row);
        if (focused === c) num.focus();
    }
}

function renderLayers(kind) {
    const host = $('#layers');
    host.innerHTML = '';
    if (kind === 'solo') return;
    const i = keyIndexAt(state.raw, state.role, state.time);
    const key = i >= 0 ? keysOf(state.raw, state.role)[i] : null;
    const now = sampled();
    const h = document.createElement('h3');
    h.textContent = 'Layers with the partner';
    host.append(h);
    const help = document.createElement('p');
    help.className = 'small';
    help.textContent = 'From this key on: put a part behind the partner\'s body, over it, or back where it normally is.';
    host.append(help);
    const order = document.createElement('div');
    order.className = 'layer';
    const ol = document.createElement('span');
    ol.textContent = 'Whole person';
    const os = document.createElement('select');
    for (const [v, t] of [['', now.order ? `(still ${now.order === 'front' ? 'in front' : 'behind'})` : '(as before)'], ['front', 'in front'], ['back', 'behind']]) os.append(new Option(t, v));
    os.value = key?.order || '';
    os.addEventListener('change', () => setRaw(setOrder(state.raw, state.role, state.time, os.value)));
    order.append(ol, os);
    host.append(order);
    const person = state.people[personFor(state.role)]?.puppet || state.people[0]?.puppet;
    const parts = person ? person.rig.parts.map(p => p.name) : PART_NAMES;
    for (const part of parts) {
        if (part === 'face') continue;
        const row = document.createElement('div');
        row.className = 'layer';
        const name = document.createElement('span');
        name.textContent = partLabel(person?.rig, part);
        const sel = document.createElement('select');
        const current = now.layers?.[part] || 'normal';
        for (const [v, t] of [['', `(${current.replace(/_/g, ' ')})`], ['behind_partner', 'behind partner'], ['over_partner', 'over partner'], ['normal', 'normal']]) sel.append(new Option(t, v));
        sel.value = key?.layers?.[part] || '';
        sel.addEventListener('change', () => setRaw(setLayer(state.raw, state.role, state.time, part, sel.value)));
        row.append(name, sel);
        host.append(row);
    }
}

function renderKeys() {
    const host = $('#keys');
    host.innerHTML = '';
    const s = state.raw.seconds || 1;
    for (const k of keysOf(state.raw, state.role)) {
        const i = document.createElement('i');
        i.style.left = `${(k.t / s) * 100}%`;
        i.title = `${Number(k.t).toFixed(2)} s`;
        host.append(i);
    }
}

function showTime() {
    $('#rng-time').value = String(state.time);
    $('#time').textContent = `${state.time.toFixed(2)} s`;
}

function jumpTo(t) {
    state.time = Math.max(0, Math.min(state.raw.seconds, t));
    renderChannels();
    renderHands();
    renderLayers(kindOf(state.raw) === 'solo' ? 'solo' : 'pair');
    showTime();
}

/* ---- the rig test --------------------------------------------------------------------------------------------------- */

function runTest() {
    if (!state.people[0]) { say('Load or rig a character first.', true); return; }
    state.playing = false;
    $('#btn-play').textContent = '▶';
    state.test = { start: performance.now() / 1000 };
    say('Playing the test poses. Watch the shoulders, elbows, neck and hips for gaps or slices that move with the wrong part.');
}

function drawSheet() {
    const who = state.people[personFor(state.role)]?.puppet || state.people[0]?.puppet;
    if (!who) { say('Load or rig a character first.', true); return; }
    const c = $('#sheet-canvas');
    const cw = 260, chh = 400, cols = 5, rows = Math.ceil(TEST_POSES.length / cols);
    c.width = cw * cols; c.height = chh * rows;
    const g = c.getContext('2d');
    g.fillStyle = '#f2efe8';
    g.fillRect(0, 0, c.width, c.height);
    TEST_POSES.forEach((pose, i) => {
        const x = (i % cols) * cw, y = Math.floor(i / cols) * chh;
        const bh = chh - 40, bw = bh * who.rig.size[0] / who.rig.size[1];
        const box = { x: x + (cw - bw) / 2, y: y + 6, width: bw, height: bh };
        const posed = [{ place: placeMatrix(who.rig, box, who.rig.facing === 'left'), mats: poseBones(who.rig, pose.ch) }];
        const saved = [who.layers, who.order];
        who.layers = null; who.order = null;
        drawScene(g, [{ puppet: who }], posed);
        [who.layers, who.order] = saved;
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.fillStyle = '#333';
        g.font = '14px sans-serif';
        g.fillText(`${i + 1}. ${pose.title}`, x + 8, y + chh - 12);
    });
    $('#sheet').showModal();
}

/* ---- wiring --------------------------------------------------------------------------------------------------------- */

function wire() {
    $('#btn-new').addEventListener('click', () => { setRaw(newClip(kindOf(state.raw) === 'solo' ? 'solo' : 'pair')); state.time = 0; say('New clip.'); });
    $('#btn-undo').addEventListener('click', undo);
    $('#btn-redo').addEventListener('click', redo);
    $('#btn-save').addEventListener('click', saveClip);
    $('#btn-send').addEventListener('click', sendClip);
    $('#btn-test').addEventListener('click', runTest);
    $('#btn-sheet').addEventListener('click', drawSheet);
    $('#file-pose').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        const who = state.people[personFor(state.role)]?.puppet || state.people[0]?.puppet;
        if (!who) { say('Load or rig a character first.', true); return; }
        let joints;
        try { joints = readPoseFile(JSON.parse(await f.text())); } catch { say(`${f.name} is not a pose file.`, true); return; }
        if (Object.keys(joints).length < 4) { say(`${f.name} has too few body points to pose from.`, true); return; }
        const ch = channelsFromJoints(who.rig, joints);
        remember();
        for (const [c, v] of Object.entries(ch)) state.raw = setChannel(state.raw, state.role, state.time, c, v);
        recompile();
        say(`Posed the key at ${state.time.toFixed(2)} s from ${f.name} (${Object.keys(joints).length} body points). Ctrl+Z puts it back.`);
    });
    $('#file-trace').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        try { state.trace = await createImageBitmap(f); } catch { say(`${f.name} could not be opened.`, true); return; }
        $('#btn-trace-off').hidden = false;
        say('The picture is behind the character: pose over it. The picture is only shown here, not saved in the clip.');
    });
    $('#btn-trace-off').addEventListener('click', () => { state.trace = null; $('#btn-trace-off').hidden = true; });
    $('#sheet-save').addEventListener('click', () => $('#sheet-canvas').toBlob(b => download('pose-sheet.png', b), 'image/png'));
    $('#file-clip').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        try { openClip(JSON.parse(await f.text()), f.name); } catch { say(`${f.name} is not a clip file.`, true); }
    });
    $('#sel-builtin').addEventListener('change', async (ev) => {
        const file = ev.target.value;
        ev.target.value = '';
        if (!file) return;
        try { openClip(await (await fetch(`clips/${encodeURIComponent(file)}`)).json(), file); } catch { say(`Could not open ${file}.`, true); }
    });
    const field = (sel, fn) => $(sel).addEventListener('change', (ev) => setRaw(fn(structuredClone(state.raw), ev.target)));
    field('#clip-name', (r, el) => { r.clip = el.value; return r; });
    field('#clip-title', (r, el) => { r.title = el.value; return r; });
    field('#clip-aliases', (r, el) => { r.aliases = el.value.split(','); return r; });
    field('#clip-repeat', (r, el) => { r.repeat = Math.max(1, Math.min(20, Number(el.value) || 1)); return r; });
    field('#clip-loop', (r, el) => { r.loop = el.checked; return r; });
    field('#clip-idle', (r, el) => { r.idle = el.checked; return r; });
    $('#clip-seconds').addEventListener('change', (ev) => setRaw(setSeconds(state.raw, ev.target.value)));
    $$('input[name="kind"]').forEach(r => r.addEventListener('change', () => { setRaw(setKind(state.raw, r.value)); }));
    $$('input[name="role"]').forEach(r => r.addEventListener('change', () => { state.role = r.value; state.selectedPart = ''; renderPanels(); }));
    $('#chk-idle').addEventListener('change', (ev) => { state.idle = ev.target.checked; });
    $('#rng-gap').addEventListener('input', (ev) => { state.gap = Number(ev.target.value); });
    $('#rng-time').addEventListener('input', (ev) => { state.playing = false; $('#btn-play').textContent = '▶'; jumpTo(Number(ev.target.value)); });
    $('#btn-play').addEventListener('click', togglePlay);
    $('#btn-prev').addEventListener('click', () => {
        const prev = keysOf(state.raw, state.role).map(k => k.t).filter(t => t < state.time - 1e-3).pop();
        jumpTo(prev ?? 0);
    });
    $('#btn-next').addEventListener('click', () => {
        const next = keysOf(state.raw, state.role).map(k => k.t).find(t => t > state.time + 1e-3);
        jumpTo(next ?? state.raw.seconds);
    });
    $('#btn-addkey').addEventListener('click', () => {
        const ch = sampled().channels;
        const full = Object.fromEntries(CHANNELS.map(c => [c, ch[c] ?? 0]));
        setRaw(addKey(state.raw, state.role, state.time, full));
        say(`Key at ${state.time.toFixed(2)} s holds the whole pose.`);
    });
    $('#btn-delkey').addEventListener('click', () => setRaw(deleteKey(state.raw, state.role, state.time)));
    window.addEventListener('keydown', (ev) => {
        const inDialog = $('#rigpic').open;
        const key = ev.key.toLowerCase();
        if ((ev.ctrlKey || ev.metaKey) && (key === 'z' || key === 'y')) {
            const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName || '') && !['range', 'checkbox', 'radio', 'file'].includes(document.activeElement.type);
            if (typing) return; // the box's own undo
            ev.preventDefault();
            const isRedo = key === 'y' || ev.shiftKey;
            if (inDialog) (isRedo ? rigRedo : rigUndo)();
            else (isRedo ? redo : undo)();
            return;
        }
        if (inDialog) return;
        const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '') && document.activeElement.type !== 'range';
        if (typing) return;
        if (ev.key === ' ') { ev.preventDefault(); togglePlay(); }
        if (ev.key === 'Delete') $('#btn-delkey').click();
        if (ev.key === 'Escape') { state.test = null; state.selectedPart = ''; }
    });
    for (const box of $$('.who')) {
        const i = Number(box.dataset.who);
        $('.file-rigdir', box).addEventListener('change', (ev) => { const files = ev.target.files; if (files?.length) loadFromFolder(i, files); ev.target.value = ''; });
        $('.btn-st', box).addEventListener('click', () => {
            const folder = $('.st-folder', box).value.trim().replace(/^\/+|\/+$/g, '');
            if (!folder) { say('Type the sprite folder name first, e.g. Elowen.', true); return; }
            loadFromUrl(i, `/characters/${folder.split('/').map(encodeURIComponent).join('/')}/rig/`, folder);
        });
        $('.btn-rigpic', box).addEventListener('click', () => openRigPicture(i));
    }
}

function togglePlay() {
    state.test = null;
    state.playing = !state.playing;
    if (state.playing && state.compiled && state.time >= state.compiled.seconds - 1e-3) state.time = 0;
    $('#btn-play').textContent = state.playing ? '❚❚' : '▶';
}

function openClip(raw, from) {
    if (!raw || typeof raw !== 'object' || !(raw.solo || raw.lead || raw.follow)) { say(`${from} is not a Paperdoll clip.`, true); return; }
    const copy = structuredClone(raw);
    if (copy.layers) {
        // Clip-wide layers become layers on each person's first key, which the animator shows and edits.
        for (const role of ['lead', 'follow']) {
            for (const [part, where] of Object.entries(copy.layers[role] || {})) {
                copy[role] ||= [{ t: 0 }];
                const first = copy[role].find(k => k.t === 0) || (copy[role].unshift({ t: 0 }), copy[role][0]);
                first.layers = { ...(first.layers || {}), [part]: first.layers?.[part] || where };
            }
        }
        delete copy.layers;
    }
    state.time = 0;
    state.test = null;
    setRaw(copy);
    say(`Opened ${from}.`);
}

function download(name, blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.append(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}

function saveClip() {
    const { clip, problems } = compile(state.raw);
    if (!clip) { say(`Not saved: ${problems[0]}`, true); return; }
    const out = cleanClip(state.raw);
    download(`${out.clip}.json`, new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }));
    say(`Saved ${out.clip}.json. In SillyTavern: Paperdoll's settings > Import a clip.`);
}

function sendClip() {
    const { clip, problems } = compile(state.raw);
    if (!clip) { say(`Not sent: ${problems[0]}`, true); return; }
    if (!('BroadcastChannel' in window)) { say('This browser cannot send to SillyTavern; save the clip file instead.', true); return; }
    const bc = new BroadcastChannel('paperdoll');
    const out = cleanClip(state.raw);
    let answered = false;
    bc.onmessage = (ev) => {
        if (ev.data?.type !== 'clip-saved' || ev.data.name !== out.clip) return;
        answered = true;
        say(ev.data.ok ? `Paperdoll in SillyTavern now has "${out.clip}".` : `SillyTavern refused it: ${ev.data.problem}`, !ev.data.ok);
        bc.close();
    };
    bc.postMessage({ type: 'clip', clip: out });
    setTimeout(() => {
        if (answered) return;
        bc.close();
        say('No SillyTavern tab with Paperdoll answered. Open this page from Paperdoll\'s settings in SillyTavern, or save the clip and import it.', true);
    }, 1500);
}

/* ---- rig a picture -------------------------------------------------------------------------------------------------- */

const LABEL_COLORS = ['', '#e0c341', '#ef6f6f', '#4fa3ff', '#2ad1c9', '#b07cff', '#ff8fd0', '#78d65a', '#ff9f40'];
const rp = {
    who: 0, img: null, data: null, cut: null, keyed: null, joints: null, built: null, drag: null,
    hairFront: null, hairBack: null, undo: [], redo: [], stroke: null,
    shapes: [], // { name, hand, image, offset } hand shapes from copies of the master
};

function openRigPicture(i) {
    rp.who = i;
    $('#rp-msg').textContent = rp.img ? 'Drag the dots or brush the parts, then Build.' : 'Load the master picture to start.';
    $('#rigpic').showModal();
    drawRigPicture();
}

function rpMode() {
    return $('input[name="rp-mode"]:checked').value;
}

function rigUndo() {
    const step = rp.undo.pop();
    if (!step) { $('#rp-msg').textContent = 'Nothing to undo.'; return; }
    if (step.kind === 'joints') rp.joints = step.before;
    else for (let k = 0; k < step.changes.length; k += 2) rp.cut.labels[step.changes[k]] = step.changes[k + 1];
    rp.redo.push(step);
    afterRigEdit(step.kind);
}

function rigRedo() {
    const step = rp.redo.pop();
    if (!step) { $('#rp-msg').textContent = 'Nothing to redo.'; return; }
    if (step.kind === 'joints') rp.joints = step.after;
    else for (let k = 0; k < step.changes.length; k += 2) rp.cut.labels[step.changes[k]] = step.label;
    rp.undo.push(step);
    afterRigEdit(step.kind);
}

function afterRigEdit(kind) {
    if (kind === 'paint' && rp.built) rebuild('Updated the parts.');
    else { if (kind === 'joints') rp.cut = null; drawRigPicture(); }
}

function drawRigPicture() {
    const c = $('#rp-canvas');
    const g = c.getContext('2d');
    if (!rp.img) { c.width = 400; c.height = 300; g.clearRect(0, 0, 400, 300); return; }
    c.width = rp.img.width; c.height = rp.img.height;
    g.clearRect(0, 0, c.width, c.height);
    const mode = rpMode();
    if (mode === 'paint' && rp.cut) {
        // Each pixel coloured by its part, over a dim copy of the picture.
        g.globalAlpha = 0.55;
        g.drawImage(rp.img, 0, 0);
        g.globalAlpha = 1;
        const id = g.getImageData(0, 0, c.width, c.height);
        const colors = LABEL_COLORS.map(h => h ? [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)] : null);
        for (let p = 0; p < rp.cut.labels.length; p++) {
            const col = colors[rp.cut.labels[p]];
            if (!col) continue;
            id.data[p * 4] = (id.data[p * 4] + col[0]) >> 1;
            id.data[p * 4 + 1] = (id.data[p * 4 + 1] + col[1]) >> 1;
            id.data[p * 4 + 2] = (id.data[p * 4 + 2] + col[2]) >> 1;
            id.data[p * 4 + 3] = 255;
        }
        g.putImageData(id, 0, 0);
        return;
    }
    if (rp.built?.preview) g.drawImage(rp.built.preview, 0, 0); else g.drawImage(rp.img, 0, 0);
    const j = rp.joints;
    const pairs = [['nose', 'neck'], ['neck', 'shoulder_R'], ['shoulder_R', 'elbow_R'], ['elbow_R', 'wrist_R'], ['neck', 'shoulder_L'], ['shoulder_L', 'elbow_L'], ['elbow_L', 'wrist_L'],
        ['neck', 'hip_R'], ['hip_R', 'knee_R'], ['knee_R', 'ankle_R'], ['neck', 'hip_L'], ['hip_L', 'knee_L'], ['knee_L', 'ankle_L']];
    g.lineWidth = 3;
    for (const [a, b] of pairs) {
        g.strokeStyle = a.endsWith('_L') || b.endsWith('_L') ? 'rgba(90,200,120,.9)' : a.endsWith('_R') || b.endsWith('_R') ? 'rgba(240,150,60,.9)' : 'rgba(122,167,217,.9)';
        g.beginPath(); g.moveTo(...j[a]); g.lineTo(...j[b]); g.stroke();
    }
    g.font = 'bold 13px sans-serif';
    for (const [name, p] of Object.entries(j)) {
        g.fillStyle = name.endsWith('_L') ? '#5ac878' : name.endsWith('_R') ? '#f0963c' : '#7aa7d9';
        g.beginPath(); g.arc(p[0], p[1], 8, 0, Math.PI * 2); g.fill();
        g.strokeStyle = '#000'; g.lineWidth = 3;
        const label = name.replace(/_R$/, ' (right)').replace(/_L$/, ' (left)');
        g.strokeText(label, p[0] + 10, p[1] - 8);
        g.fillStyle = '#fff';
        g.fillText(label, p[0] + 10, p[1] - 8);
    }
}

function rebuild(message) {
    const cut = rp.keyed;
    const name = $('#rp-name').value.trim();
    const facing = $('#rp-facing').value === 'auto' ? guessFacing(rp.joints) : $('#rp-facing').value;
    const { rig, files, problems, cut: made } = buildRig(cut, rp.joints, name, { labels: rp.cut?.labels, face: rp.cut?.face, facing, hairFront: rp.hairFront, hairBack: rp.hairBack });
    if (!rig) { $('#rp-msg').textContent = problems.join(' '); return; }
    rp.cut = made;
    for (const sh of rp.shapes) {
        const file = `${sh.hand}_${sh.name}.png`;
        files.push({ name: file, image: sh.image });
        if (rig.parts.some(p => p.name === sh.hand)) ((rig.hands ||= {})[sh.name] ||= {})[sh.hand] = { file, offset: sh.offset };
    }
    const canvases = {};
    for (const f of files) {
        const cv = document.createElement('canvas');
        cv.width = f.image.width; cv.height = f.image.height;
        const g = cv.getContext('2d');
        const id = g.createImageData(f.image.width, f.image.height);
        id.data.set(f.image.data);
        g.putImageData(id, 0, 0);
        canvases[f.name] = cv;
    }
    const read = readRig(rig);
    if (!read.rig) { $('#rp-msg').textContent = read.problems.join(' '); return; }
    const images = Object.fromEntries(read.rig.parts.filter(p => !p.overlay).map(p => [p.name, canvases[p.file]]));
    for (const [shape, byHand] of Object.entries(read.rig.hands || {})) for (const [hand, pic] of Object.entries(byHand)) images[`${hand}:${shape}`] = canvases[pic.file];
    const preview = document.createElement('canvas');
    preview.width = rp.img.width; preview.height = rp.img.height;
    const pg = preview.getContext('2d');
    for (const p of read.rig.parts) if (!p.overlay) pg.drawImage(canvases[p.file], p.offset[0], p.offset[1]);
    rp.built = { rig, canvases, preview };
    setPerson(rp.who, { rig: read.rig, images, mask: canvases['face_mask.png'] || null }, `${name || 'picture'} (rigged here, facing ${facing})`);
    $('#rp-zip').disabled = false;
    $('#rp-msg').textContent = `${message} ${problems.length ? problems[0] : ''}`.trim();
    drawRigPicture();
}

async function readPicture(file) {
    const bmp = await createImageBitmap(file);
    const t = document.createElement('canvas');
    t.width = bmp.width; t.height = bmp.height;
    const g = t.getContext('2d');
    g.drawImage(bmp, 0, 0);
    return { bmp, data: g.getImageData(0, 0, t.width, t.height) };
}

function wireRigPicture() {
    const c = $('#rp-canvas');
    const labelSel = $('#rp-label');
    for (let i = 1; i < LABELS.length; i++) labelSel.append(new Option(PART_LABELS[LABELS[i]] || LABELS[i], String(i)));
    labelSel.append(new Option('Nothing (take it out)', '0'));
    for (const r of $$('input[name="rp-mode"]')) r.addEventListener('change', () => {
        const paint = rpMode() === 'paint';
        if (paint && !rp.cut) {
            if (!rp.keyed) { $('#rp-msg').textContent = 'Load a picture and press Build first.'; $('input[name="rp-mode"][value="joints"]').checked = true; return; }
            rebuild('Built from the joints.');
        }
        $('#rp-brushbar').hidden = !paint;
        c.style.cursor = paint ? 'crosshair' : 'grab';
        drawRigPicture();
    });
    $('#rp-pic').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        const { bmp, data } = await readPicture(f);
        rp.img = bmp;
        rp.data = data;
        rp.keyed = removeBackground(data, Number($('#rp-tol').value));
        rp.joints = standardJoints(bmp.width, bmp.height, $('#rp-facing').value === 'front' ? 'front' : 'right');
        rp.built = null; rp.cut = null; rp.undo = []; rp.redo = [];
        $('#rp-zip').disabled = true;
        if (!$('#rp-name').value) $('#rp-name').value = f.name.replace(/[-_ ]?master.*$/i, '').replace(/\.[a-z]+$/i, '');
        $('#rp-msg').textContent = bmp.width !== 832 || bmp.height !== 1216
            ? `The picture is ${bmp.width} × ${bmp.height}; the standard is 832 × 1216, so check every joint.`
            : 'Drag each dot onto its joint (or load the DWPose file), then press Build.';
        drawRigPicture();
    });
    $('#rp-tol').addEventListener('change', () => { if (rp.data) { rp.keyed = removeBackground(rp.data, Number($('#rp-tol').value)); rp.cut = null; $('#rp-msg').textContent = 'Background tolerance changed: press Build again.'; } });
    $('#rp-pose').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f || !rp.img) { $('#rp-msg').textContent = 'Load the picture first.'; return; }
        try {
            const before = rp.joints;
            rp.joints = jointsFromPose(JSON.parse(await f.text()), rp.img.width, rp.img.height);
            rp.undo.push({ kind: 'joints', before, after: rp.joints }); rp.redo = [];
            rp.built = null; rp.cut = null;
            $('#rp-msg').textContent = 'Joints placed from DWPose. Check them, then press Build.';
        } catch (err) { $('#rp-msg').textContent = err.message; }
        drawRigPicture();
    });
    const hairInput = (id, key, label) => $(id).addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        const { data } = await readPicture(f);
        if (rp.img && (data.width !== rp.img.width || data.height !== rp.img.height)) { $('#rp-msg').textContent = `The ${label} picture is ${data.width} × ${data.height}; it must be the size of the master.`; return; }
        rp[key] = data;
        $('#rp-msg').textContent = `${label[0].toUpperCase()}${label.slice(1)} added: it moves with the head. Press Build.`;
    });
    $('#rp-haired').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        if (!rp.keyed) { $('#rp-msg').textContent = 'Load the bald master first, then the same picture with hair.'; return; }
        const { data } = await readPicture(f);
        const split = splitHair(rp.keyed, removeBackground(data, Number($('#rp-tol').value)));
        if (!split) { $('#rp-msg').textContent = `The picture with hair is ${data.width} × ${data.height}; it must be the size of the master.`; return; }
        if (split.pixels < 50) { $('#rp-msg').textContent = 'No hair found: the two pictures look the same.'; return; }
        rp.hairFront = split.front;
        rp.hairBack = split.back;
        $('#rp-msg').textContent = 'Hair split into front and back layers that move with the head. Press Build.';
    });
    $('#rp-hand').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        if (!rp.built || !rp.cut) { $('#rp-msg').textContent = 'Build the rig first, then add hand shapes.'; return; }
        // The hand-pose workflow saves hand-<name>_00001_.png: the name comes from there unless one is typed.
        const fromFile = /hand-([a-z0-9-]+(?:_[a-z][a-z0-9-]*)*)/i.exec(f.name)?.[1];
        const name = ($('#rp-handname').value.trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_-]/g, '') || fromFile?.toLowerCase() || `shape${rp.shapes.length + 1}`).slice(0, 30);
        const { data } = await readPicture(f);
        const made = handShape(rp.keyed, removeBackground(data, Number($('#rp-tol').value)), rp.built.rig, rp.cut.labels);
        if (made.problem) { $('#rp-msg').textContent = made.problem; return; }
        rp.shapes = rp.shapes.filter(x => !(x.name === name && x.hand === made.hand));
        rp.shapes.push({ name, ...made });
        rebuild(`Added the ${made.hand === 'hand_R' ? 'right' : 'left'} hand shape "${name}". Pick it under Hand shapes in a key.`);
    });
    hairInput('#rp-hairf', 'hairFront', 'front hair');
    hairInput('#rp-hairb', 'hairBack', 'back hair');

    const at = (ev) => {
        const r = c.getBoundingClientRect();
        return [(ev.clientX - r.left) * c.width / r.width, (ev.clientY - r.top) * c.height / r.height];
    };
    const brush = (p) => {
        const radius = Number($('#rp-size').value) * c.width / c.getBoundingClientRect().width;
        const label = Number(labelSel.value);
        const changes = paintLabels(rp.cut.labels, (q) => rp.keyed.data[q * 4 + 3] > 8, c.width, c.height, p[0], p[1], radius, label);
        if (changes.length) { rp.stroke.changes.push(...changes); drawRigPicture(); }
    };
    c.addEventListener('pointerdown', (ev) => {
        if (!rp.joints) return;
        const p = at(ev);
        if (rpMode() === 'paint') {
            if (!rp.cut) return;
            rp.stroke = { kind: 'paint', label: Number(labelSel.value), changes: [] };
            c.setPointerCapture?.(ev.pointerId);
            brush(p);
            return;
        }
        let best = null, bd = 30 * c.width / c.getBoundingClientRect().width;
        for (const [name, q] of Object.entries(rp.joints)) {
            const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (d < bd) { bd = d; best = name; }
        }
        if (best) { rp.drag = { name: best, before: rp.joints }; c.setPointerCapture?.(ev.pointerId); }
    });
    c.addEventListener('pointermove', (ev) => {
        if (rp.stroke) { brush(at(ev)); return; }
        if (!rp.drag) return;
        rp.joints = moveJoint(rp.joints, rp.drag.name, at(ev), $('#rp-sym').checked);
        drawRigPicture();
    });
    c.addEventListener('pointerup', () => {
        if (rp.stroke) {
            if (rp.stroke.changes.length) { rp.undo.push(rp.stroke); rp.redo = []; rebuild('Updated the parts.'); }
            rp.stroke = null;
            return;
        }
        if (rp.drag) {
            rp.undo.push({ kind: 'joints', before: rp.drag.before, after: rp.joints }); rp.redo = [];
            rp.built = null; rp.cut = null;
            rp.drag = null;
            drawRigPicture();
        }
    });
    $('#rp-build').addEventListener('click', () => {
        if (!rp.keyed) { $('#rp-msg').textContent = 'Load the picture first.'; return; }
        if (rpMode() !== 'paint') rp.cut = null;
        rebuild(`${rp.keyed.keyed ? 'Background removed. ' : ''}Built. Press Test the rig (top bar) to see it bend, or Fix parts with a brush.`);
    });
    $('#rp-undo').addEventListener('click', rigUndo);
    $('#rp-redo').addEventListener('click', rigRedo);
    $('#rp-zip').addEventListener('click', async () => {
        if (!rp.built) return;
        const files = [{ name: 'rig/rig.json', data: JSON.stringify(rp.built.rig, null, 2) }];
        const png = (cv) => new Promise(res => cv.toBlob(b => b.arrayBuffer().then(a => res(new Uint8Array(a))), 'image/png'));
        for (const [n, cv] of Object.entries(rp.built.canvases)) files.push({ name: `rig/${n}`, data: await png(cv) });
        files.push({ name: 'rig/preview.png', data: await png(rp.built.preview) });
        const name = ($('#rp-name').value.trim() || 'character').replace(/[^A-Za-z0-9 _-]/g, '') || 'character';
        download(`${name}-rig.zip`, new Blob([makeZip(files)], { type: 'application/zip' }));
    });
}

/* ---- start ---------------------------------------------------------------------------------------------------------- */

async function start() {
    wire();
    wireRigPicture();
    try {
        const index = await (await fetch('clips/index.json')).json();
        for (const f of index.clips || []) $('#sel-builtin').append(new Option(f.replace(/\.json$/, '').replace(/_/g, ' '), f));
    } catch { /* opened without the clips folder */ }
    recompile();
    state.undo = [];
    await loadFromUrl(0, 'demo/rig/', 'demo (Pip)');
    requestAnimationFrame(tick);
}

start();
