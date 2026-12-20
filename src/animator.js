/**
 * The Paperdoll animator (animator.html): load or rig a character, pose it on a timeline, and save the clip. Opened
 * from SillyTavern (Paperdoll's settings > Open the animator) it can load rigs from sprite folders and send a finished
 * clip straight to Paperdoll; opened on its own it works with files.
 */

import { readRig, poseBones, mul, apply, invert, sampleClip, placeMatrix } from './rig-core.js';
import { BONE_NAMES, ROOT_CHANNELS, REACH_CHANNELS, ARMS, ANCHORS, PART_NAMES } from './rig-spec.js';
import { Puppet, poseScene, drawScene } from './scene.js';
import { rigFor } from './loader.js';
import {
    newClip, kindOf, setKind, keysOf, keyIndexAt, setChannel, addKey, deleteKey, setLayer, setOrder, setTarget,
    setSeconds, cleanClip, compile,
} from './clip-edit.js';
import { removeBackground, buildRig, standardJoints, jointsFromPose } from './cutout.js';
import { makeZip } from './zip.js';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const CHANNELS = [...BONE_NAMES.filter(b => b !== 'root'), ...ROOT_CHANNELS, ...REACH_CHANNELS];
const LABEL = {
    torso: 'Body (bend at hips)', head: 'Head', upper_arm_R: 'Near upper arm', forearm_R: 'Near forearm', upper_arm_L: 'Far upper arm',
    forearm_L: 'Far forearm', thigh_R: 'Near thigh', shin_R: 'Near shin', thigh_L: 'Far thigh', shin_L: 'Far shin',
    root_x: 'Move sideways (× height)', root_y: 'Move up (× height)', root_rot: 'Lean whole body', reach_hand_R: 'Near hand reaches', reach_hand_L: 'Far hand reaches',
};

const state = {
    people: [null, null], // { puppet, source }
    raw: newClip('solo'),
    compiled: null,
    problems: [],
    role: 'solo',
    time: 0,
    playing: false,
    bone: 'upper_arm_L',
    idle: false,
    gap: 0.55,
    undo: [],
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

/* ---- the clip ------------------------------------------------------------------------------------------------------- */

function remember() {
    state.undo.push(JSON.stringify(state.raw));
    if (state.undo.length > 100) state.undo.shift();
}

function setRaw(raw, { keepUndo = false } = {}) {
    if (!keepUndo) remember();
    state.raw = raw;
    recompile();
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
    if (!state.compiled) return { channels: {}, layers: {}, order: null };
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
    if (i === 0 && !state.people[1]) setPerson(1, loaded, `${source} (copy)`);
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
        const f = byName.get(p.file);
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
    const pair = kindOf(state.raw) !== 'solo';
    const bh = canvas.height * 0.86;
    const a = state.people[0]?.puppet;
    if (!a) return { entries: [], k };
    const bw = bh * a.rig.size[0] / a.rig.size[1];
    const cx = canvas.width / 2, top = canvas.height - bh - canvas.height * 0.04;
    const entries = [];
    if (!pair) entries.push({ puppet: a, box: { x: cx - bw / 2, y: top, width: bw, height: bh }, mirror: a.rig.facing === 'left' });
    else {
        const b = state.people[1]?.puppet || a;
        entries.push({ puppet: a, box: { x: cx - bw * (0.5 + state.gap / 2), y: top, width: bw, height: bh }, mirror: a.rig.facing === 'left', partner: 1 });
        entries.push({ puppet: b, box: { x: cx - bw * (0.5 - state.gap / 2), y: top, width: bw, height: bh }, mirror: b.rig.facing !== 'left', partner: 0 });
    }
    return { entries, k };
}

function frame() {
    const { entries, k } = layout();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!entries.length) { requestAnimationFrame(tick); return; }
    const roles = entries.length === 2 ? ['lead', 'follow'] : ['solo'];
    entries.forEach((e, i) => {
        const p = e.puppet;
        p.clip = state.compiled;
        p.role = roles[i];
        p.started = 0;
        p.ending = null;
    });
    const t = Math.min(state.time, (state.compiled?.seconds || 1) - 1e-4);
    const posed = poseScene(entries, t, { idle: state.idle ? 1 : 0 });
    drawScene(ctx, entries, posed, entries.length === 2 ? [1, 0] : [0]);
    view = { entries, posed, k };
    // The picked bone: its pivot and its length, on the person being edited.
    const i = entries.length === 2 ? personFor(state.role) : 0;
    const e = entries[i];
    const rest = e.puppet.rig.bones[state.bone];
    if (rest && posed[i]) {
        const m = mul(posed[i].place, posed[i].mats[state.bone]);
        const a = apply(m, rest.pivot), b = apply(m, rest.tip);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.strokeStyle = '#7aa7d9'; ctx.fillStyle = '#7aa7d9'; ctx.lineWidth = 3 * k;
        ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
        ctx.beginPath(); ctx.arc(a[0], a[1], 6 * k, 0, Math.PI * 2); ctx.fill();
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

/* ---- picking and dragging on the stage -------------------------------------------------------------------------------- */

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

function hitPart(i, x, y) {
    const e = view.entries[i], posed = view.posed[i];
    if (!e || !posed) return null;
    const parts = [...e.puppet.rig.parts].reverse();
    for (const part of parts) {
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

let drag = null;
canvas.addEventListener('pointerdown', (ev) => {
    if (!view.entries.length || !state.compiled) return;
    const r = canvas.getBoundingClientRect();
    const x = (ev.clientX - r.left) * view.k, y = (ev.clientY - r.top) * view.k;
    let i = view.entries.length === 2 ? personFor(state.role) : 0;
    let part = hitPart(i, x, y);
    if (!part && view.entries.length === 2) {
        // A click on the other person switches to editing them.
        const other = 1 - i;
        const hit = hitPart(other, x, y);
        if (hit) { state.role = other === 1 ? 'follow' : 'lead'; i = other; part = hit; }
    }
    if (part) state.bone = part.bone === 'root' ? 'torso' : part.bone;
    const e = view.entries[i];
    const posed = view.posed[i];
    const ch = sampled().channels;
    remember();
    if (ev.shiftKey) {
        drag = { kind: 'move', x0: x, y0: y, rx: ch.root_x || 0, ry: ch.root_y || 0, scale: e.box.height, mirror: e.mirror };
    } else {
        const rest = e.puppet.rig.bones[state.bone];
        const pivot = apply(mul(posed.place, posed.mats[state.bone]), rest.pivot);
        drag = { kind: 'turn', pivot, a0: Math.atan2(y - pivot[1], x - pivot[0]), v0: ch[state.bone] || 0, mirror: e.mirror, bone: state.bone };
    }
    canvas.setPointerCapture(ev.pointerId);
    renderPanels();
});
canvas.addEventListener('pointermove', (ev) => {
    if (!drag) return;
    const r = canvas.getBoundingClientRect();
    const x = (ev.clientX - r.left) * view.k, y = (ev.clientY - r.top) * view.k;
    if (drag.kind === 'turn') {
        let d = (Math.atan2(y - drag.pivot[1], x - drag.pivot[0]) - drag.a0) * 180 / Math.PI;
        d = ((d + 540) % 360) - 180;
        if (drag.mirror) d = -d;
        state.raw = setChannel(state.raw, state.role, state.time, drag.bone, drag.v0 + d);
    } else {
        const dx = (x - drag.x0) / drag.scale * (drag.mirror ? -1 : 1);
        const dy = -(y - drag.y0) / drag.scale;
        state.raw = setChannel(state.raw, state.role, state.time, 'root_x', drag.rx + dx);
        state.raw = setChannel(state.raw, state.role, state.time, 'root_y', drag.ry + dy);
    }
    state.compiled = compile(state.raw).clip;
    renderChannels();
});
const endDrag = () => { if (drag) { drag = null; recompile(); } };
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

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
    renderLayers(kind);
    renderKeys();
    showTime();
}

function renderTargets(kind) {
    const host = $('#targets');
    host.innerHTML = '<h3>Hands reach for</h3>';
    const roles = kind === 'solo' ? ['solo'] : ['lead', 'follow'];
    const points = Object.keys(ANCHORS);
    for (const role of roles) {
        for (const hand of Object.keys(ARMS)) {
            const lab = document.createElement('label');
            lab.textContent = `${role === 'solo' ? '' : role === 'lead' ? 'Lead: ' : 'Partner: '}${hand === 'hand_R' ? 'near hand' : 'far hand'} `;
            const sel = document.createElement('select');
            const opts = [['', 'nothing'], ...points.map(p => [`self.${p}`, `own ${p.replace(/_/g, ' ')}`])];
            if (role !== 'solo') opts.push(...points.map(p => [`partner.${p}`, `partner's ${p.replace(/_/g, ' ')}`]));
            for (const [v, t] of opts) sel.append(new Option(t, v));
            sel.value = state.raw.targets?.[role]?.[hand] || '';
            sel.addEventListener('change', () => setRaw(setTarget(state.raw, role, hand, sel.value)));
            lab.append(sel);
            host.append(lab);
        }
    }
    const note = document.createElement('small');
    note.textContent = 'Set how strongly each hand reaches in the keys (the "hand reaches" rows), 0 to 1.';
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
        name.textContent = LABEL[c] || c;
        if (BONE_NAMES.includes(c)) name.addEventListener('click', () => { state.bone = c; renderChannels(); });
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
    const help = document.createElement('small');
    help.textContent = 'From this key on: put a part behind the partner\'s body, over it, or back where it normally is.';
    host.append(help);
    const order = document.createElement('div');
    order.className = 'layer';
    const ol = document.createElement('span');
    ol.textContent = 'Whole person';
    const os = document.createElement('select');
    for (const [v, t] of [['', now.order ? `(still ${now.order})` : '(as before)'], ['front', 'in front'], ['back', 'behind']]) os.append(new Option(t, v));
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
        name.textContent = part.replace(/_/g, ' ');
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
    renderLayers(kindOf(state.raw) === 'solo' ? 'solo' : 'pair');
    showTime();
}

/* ---- wiring --------------------------------------------------------------------------------------------------------- */

function wire() {
    $('#btn-new').addEventListener('click', () => { setRaw(newClip(kindOf(state.raw) === 'solo' ? 'solo' : 'pair')); state.time = 0; say('New clip.'); });
    $('#btn-undo').addEventListener('click', undo);
    $('#btn-save').addEventListener('click', saveClip);
    $('#btn-send').addEventListener('click', sendClip);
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
    $$('input[name="role"]').forEach(r => r.addEventListener('change', () => { state.role = r.value; renderPanels(); }));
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
        const typing = /INPUT|SELECT|TEXTAREA/.test(document.activeElement?.tagName || '') && document.activeElement.type !== 'range';
        if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') { ev.preventDefault(); undo(); return; }
        if (typing) return;
        if (ev.key === ' ') { ev.preventDefault(); togglePlay(); }
        if (ev.key === 'Delete') $('#btn-delkey').click();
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
    state.playing = !state.playing;
    if (state.playing && state.compiled && state.time >= state.compiled.seconds - 1e-3) state.time = 0;
    $('#btn-play').textContent = state.playing ? '❚❚' : '▶';
}

function undo() {
    const prev = state.undo.pop();
    if (!prev) { say('Nothing to undo.'); return; }
    state.raw = JSON.parse(prev);
    recompile();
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

const rp = { who: 0, img: null, data: null, joints: null, built: null, drag: null };

function openRigPicture(i) {
    rp.who = i;
    $('#rp-msg').textContent = 'Load the master picture to start.';
    $('#rigpic').showModal();
    drawRigPicture();
}

function drawRigPicture() {
    const c = $('#rp-canvas');
    const g = c.getContext('2d');
    if (!rp.img) { c.width = 400; c.height = 300; g.clearRect(0, 0, 400, 300); return; }
    c.width = rp.img.width; c.height = rp.img.height;
    g.clearRect(0, 0, c.width, c.height);
    if (rp.built?.preview) g.drawImage(rp.built.preview, 0, 0); else g.drawImage(rp.img, 0, 0);
    const j = rp.joints;
    const pairs = [['nose', 'neck'], ['neck', 'shoulder_R'], ['shoulder_R', 'elbow_R'], ['elbow_R', 'wrist_R'], ['neck', 'shoulder_L'], ['shoulder_L', 'elbow_L'], ['elbow_L', 'wrist_L'],
        ['neck', 'hip_R'], ['hip_R', 'knee_R'], ['knee_R', 'ankle_R'], ['neck', 'hip_L'], ['hip_L', 'knee_L'], ['knee_L', 'ankle_L']];
    g.lineWidth = 3;
    for (const [a, b] of pairs) {
        g.strokeStyle = a.endsWith('_L') || b.endsWith('_L') ? 'rgba(90,200,120,.9)' : 'rgba(240,150,60,.9)';
        g.beginPath(); g.moveTo(...j[a]); g.lineTo(...j[b]); g.stroke();
    }
    g.font = '13px sans-serif';
    for (const [name, p] of Object.entries(j)) {
        g.fillStyle = name.endsWith('_L') ? '#5ac878' : name.endsWith('_R') ? '#f0963c' : '#7aa7d9';
        g.beginPath(); g.arc(p[0], p[1], 7, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#fff';
        g.fillText(name.replace('_R', ' (near)').replace('_L', ' (far)'), p[0] + 9, p[1] - 6);
    }
}

function wireRigPicture() {
    const c = $('#rp-canvas');
    $('#rp-pic').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f) return;
        rp.img = await createImageBitmap(f);
        const t = document.createElement('canvas');
        t.width = rp.img.width; t.height = rp.img.height;
        const g = t.getContext('2d');
        g.drawImage(rp.img, 0, 0);
        rp.data = g.getImageData(0, 0, t.width, t.height);
        rp.joints = standardJoints(rp.img.width, rp.img.height);
        rp.built = null;
        $('#rp-zip').disabled = true;
        if (!$('#rp-name').value) $('#rp-name').value = f.name.replace(/[-_ ]?master.*$/i, '').replace(/\.[a-z]+$/i, '');
        $('#rp-msg').textContent = rp.img.width !== 832 || rp.img.height !== 1216
            ? `The picture is ${rp.img.width} × ${rp.img.height}; the standard is 832 × 1216, so check every joint.`
            : 'Drag each dot onto its joint, then build.';
        drawRigPicture();
    });
    $('#rp-pose').addEventListener('change', async (ev) => {
        const f = ev.target.files?.[0];
        ev.target.value = '';
        if (!f || !rp.img) { $('#rp-msg').textContent = 'Load the picture first.'; return; }
        try { rp.joints = jointsFromPose(JSON.parse(await f.text()), rp.img.width, rp.img.height); rp.built = null; $('#rp-msg').textContent = 'Joints placed from DWPose. Check them, then build.'; }
        catch (err) { $('#rp-msg').textContent = err.message; }
        drawRigPicture();
    });
    const at = (ev) => {
        const r = c.getBoundingClientRect();
        return [(ev.clientX - r.left) * c.width / r.width, (ev.clientY - r.top) * c.height / r.height];
    };
    c.addEventListener('pointerdown', (ev) => {
        if (!rp.joints) return;
        const p = at(ev);
        let best = null, bd = 30 * c.width / c.getBoundingClientRect().width;
        for (const [name, q] of Object.entries(rp.joints)) {
            const d = Math.hypot(q[0] - p[0], q[1] - p[1]);
            if (d < bd) { bd = d; best = name; }
        }
        if (best) { rp.drag = best; rp.built = null; c.setPointerCapture(ev.pointerId); }
    });
    c.addEventListener('pointermove', (ev) => { if (rp.drag) { rp.joints[rp.drag] = at(ev); drawRigPicture(); } });
    c.addEventListener('pointerup', () => { rp.drag = null; });
    $('#rp-build').addEventListener('click', () => {
        if (!rp.data) { $('#rp-msg').textContent = 'Load the picture first.'; return; }
        const cut = removeBackground(rp.data, Number($('#rp-tol').value));
        const name = $('#rp-name').value.trim();
        const { rig, files, problems } = buildRig(cut, rp.joints, name);
        if (!rig) { $('#rp-msg').textContent = problems.join(' '); return; }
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
        const preview = document.createElement('canvas');
        preview.width = rp.img.width; preview.height = rp.img.height;
        const pg = preview.getContext('2d');
        for (const p of read.rig.parts) if (!p.overlay) pg.drawImage(canvases[p.file], p.offset[0], p.offset[1]);
        rp.built = { rig, canvases, preview };
        setPerson(rp.who, { rig: read.rig, images, mask: canvases['face_mask.png'] || null }, `${name || 'picture'} (rigged here)`);
        $('#rp-zip').disabled = false;
        $('#rp-msg').textContent = `${cut.keyed ? 'Background removed. ' : ''}Built ${read.rig.parts.length - 1} parts${problems.length ? ` (${problems[0]})` : ''}. The picture now shows the parts put back together: it should look like the original.`;
        drawRigPicture();
    });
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
