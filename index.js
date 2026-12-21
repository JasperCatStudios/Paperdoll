/**
 * Paperdoll: cut-out puppets for WorldKit's scene sprites in SillyTavern.
 *
 * Each character whose sprite folder holds a rig/ folder (made once with the ComfyUI workflows and
 * tools/build_rig.py in this repository) is drawn as a puppet of body parts instead of a flat picture: it breathes and
 * sways, waves and dances on [wave] / [dance] tags, and plays hugs, holding hands and dances with a partner on
 * WorldKit's pair tags ([hug:Elowen]). Characters without a rig, and actions without a clip, show WorldKit's pictures
 * as before.
 */

import { Stage } from './src/stage.js';
import { loadClips, forgetRigs, rigFor, loadPicture } from './src/loader.js';
import { findClip, readClip } from './src/rig-core.js';
import { soloActions } from './src/tags.js';
import { Puppet, poseScene, drawScene, faceOverlay } from './src/scene.js';

const KEY = 'paperdoll';
const LOG = '[Paperdoll]';
const BASE = new URL('.', import.meta.url).pathname; // this extension's folder, e.g. /scripts/extensions/third-party/Paperdoll/

const DEFAULTS = Object.freeze({
    enabled: true,
    faces: true,
    idle: 1,
    pairClips: true,
    soloTags: true,
    rigFolder: 'rig',
    debug: false,
    userClips: {}, // clip name -> clip file, made in the animator
});

const ctx = () => SillyTavern.getContext();
let builtIn = [];
let clips = [];
let clipProblems = [];
let stage = null;
let lastMessageSeen = -1;
const playedFor = new Set(); // message id and swipe, so a redraw does not replay a reply's tags

function settings() {
    const all = ctx().extensionSettings;
    all[KEY] = Object.assign({}, DEFAULTS, all[KEY] || {});
    const s = all[KEY];
    s.idle = Math.max(0, Math.min(2, Number(s.idle) || 0));
    s.rigFolder = String(s.rigFolder || 'rig').replace(/[^A-Za-z0-9 _.-]/g, '').slice(0, 40) || 'rig';
    if (!s.userClips || typeof s.userClips !== 'object' || Array.isArray(s.userClips)) s.userClips = {};
    return s;
}

/* ---- your own clips (from the animator) ------------------------------------------------------------------------------ */

/** Built-in clips plus your own; one of yours with the same name or tag replaces the built-in one. */
function rebuildClips() {
    const mine = [];
    for (const [name, raw] of Object.entries(settings().userClips)) {
        const { clip } = readClip(raw);
        if (clip) mine.push(clip); else console.warn(LOG, `Your clip ${name} could not be read.`);
    }
    const taken = new Set(mine.flatMap(c => c.aliases));
    clips = [...mine, ...builtIn.filter(c => !c.aliases.some(a => taken.has(a)))];
    renderMyClips();
}

/** Keeps a clip from the animator. Returns the problem that stopped it, or ''. */
function keepClip(raw) {
    const { clip, problems } = readClip(raw);
    if (!clip) return problems[0] || 'not a clip';
    settings().userClips[clip.name] = raw;
    save();
    rebuildClips();
    stage?.scheduleSync(0);
    return '';
}

function renderMyClips() {
    const host = document.querySelector('#paperdoll_settings #paperdoll_myclips');
    if (!host) return;
    host.innerHTML = '';
    const names = Object.keys(settings().userClips).sort();
    if (!names.length) { host.textContent = 'None yet. Make one in the animator.'; return; }
    for (const name of names) {
        const row = document.createElement('div');
        row.className = 'paperdoll-myclip';
        const label = document.createElement('span');
        const c = readClip(settings().userClips[name]).clip;
        label.textContent = c ? `${c.title} [${c.aliases.slice(0, 3).join(', ')}]${c.roles.lead ? ' (two people)' : ''}` : `${name} (unreadable)`;
        const del = document.createElement('button');
        del.className = 'menu_button';
        del.type = 'button';
        del.textContent = 'Remove';
        del.addEventListener('click', () => {
            if (!confirm(`Remove your clip "${name}" from Paperdoll?`)) return;
            delete settings().userClips[name];
            save();
            rebuildClips();
        });
        row.append(label, del);
        host.append(row);
    }
    const n = document.querySelector('#paperdoll_settings #paperdoll_clips');
    if (n) n.textContent = clipSummary();
}

function clipSummary() {
    return clips.map(c => `${c.title} (${[c.roles.solo ? 'solo' : '', c.roles.lead ? 'pair' : ''].filter(Boolean).join(' and ')}: ${c.aliases.slice(0, 4).join(', ')})`).join(' · ') || 'none loaded';
}

/** The animator, opened from these settings in another tab, sends finished clips here. */
function listenToAnimator() {
    if (!('BroadcastChannel' in window)) return;
    const bc = new BroadcastChannel('paperdoll');
    bc.onmessage = (ev) => {
        if (ev.data?.type !== 'clip' || !ev.data.clip) return;
        const problem = keepClip(ev.data.clip);
        const name = String(ev.data.clip.clip ?? '');
        bc.postMessage({ type: 'clip-saved', name, ok: !problem, problem });
        if (!problem) toastr.success(`Added the clip "${name}" from the animator.`, 'Paperdoll');
    };
}

function save() {
    ctx().saveSettingsDebounced();
}

function log(...args) {
    if (settings().debug) console.log(LOG, ...args);
}

/* ---- tags in replies ----------------------------------------------------------------------------------------------- */

function markerPair() {
    // WorldKit keeps its speaker marker in its own settings (extension_settings.sillynpc); ⟦ ⟧ is its default.
    const wk = ctx().extensionSettings?.sillynpc;
    const open = String(wk?.speakerMarkerOpen ?? '').trim();
    const close = String(wk?.speakerMarkerClose ?? '').trim();
    return open && close ? { open, close } : { open: '⟦', close: '⟧' };
}

function onMessage(messageId) {
    const s = settings();
    if (!s.enabled || !s.soloTags || !stage) return;
    const chat = ctx().chat || [];
    const id = Number.isInteger(Number(messageId)) ? Number(messageId) : chat.length - 1;
    const msg = chat[id];
    if (!msg || msg.is_user || msg.is_system || id < lastMessageSeen) return;
    const key = `${id}:${msg.swipe_id ?? 0}`;
    if (playedFor.has(key)) return;
    playedFor.add(key);
    lastMessageSeen = id;
    const actions = soloActions(msg.mes, msg.name || '', markerPair(), tag => findClip(clips, tag, { paired: false }));
    for (const [name, clip] of actions) {
        const who = stage.playSolo(name, clip);
        log(`${clip.name} for ${name}`, who ? 'now' : 'when they appear');
    }
}

/* ---- the demo ------------------------------------------------------------------------------------------------------- */

let demo = null;

async function toggleDemo() {
    if (demo) { demo.close(); return; }
    const base = `${BASE}demo/rig/`;
    const loaded = await rigFor(base);
    if (!loaded?.rig) {
        toastr.error(`The demo rig could not be loaded: ${(loaded?.problems || ['rig.json not found']).join(' ')}`, 'Paperdoll');
        return;
    }
    const make = () => new Puppet(loaded.rig, loaded.images, { seed: Math.random() * 5 });
    const a = make(), b = make();
    const joy = await loadPicture(`${BASE}demo/expressions/joy.png`);
    const mkCanvas = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
    const wrap = document.createElement('div');
    wrap.id = 'paperdoll-demo';
    wrap.innerHTML = '<div class="paperdoll-demo-bar"><b>Paperdoll demo</b> <span class="paperdoll-demo-now"></span><button class="menu_button paperdoll-demo-close" title="Close">✕</button></div><canvas></canvas>';
    document.body.append(wrap);
    const canvas = wrap.querySelector('canvas');
    const label = wrap.querySelector('.paperdoll-demo-now');
    const steps = [
        { title: 'Idle', run: () => { a.stop(t()); b.stop(t()); a.face = null; } },
        { title: 'Wave, with the joy face', run: () => { a.face = faceOverlay(mkCanvas, a.rig, joy, loaded.mask); a.play(findClip(clips, 'wave', { paired: false }), 'solo', t()); } },
        { title: 'Dance', run: () => { a.face = null; a.play(findClip(clips, 'dance', { paired: false }), 'solo', t()); b.play(findClip(clips, 'dance', { paired: false }), 'solo', t() + 0.3); } },
        { title: 'Side hug [hug:Pip]', pair: true, run: () => { const c = findClip(clips, 'hug', { paired: true }); a.play(c, 'lead', t()); b.play(c, 'follow', t()); } },
        { title: 'Holding hands', pair: true, run: () => { const c = findClip(clips, 'hold_hands', { paired: true }); a.play(c, 'lead', t()); b.play(c, 'follow', t()); } },
        { title: 'Dancing together', pair: true, run: () => { const c = findClip(clips, 'dance', { paired: true }); a.play(c, 'lead', t()); b.play(c, 'follow', t()); } },
    ];
    const t = () => performance.now() / 1000;
    let step = -1, stepAt = 0, raf = 0, pair = false;
    const next = () => {
        step = (step + 1) % steps.length;
        stepAt = t();
        pair = Boolean(steps[step].pair);
        if (!pair) { a.stop(t()); b.stop(t()); }
        steps[step].run();
        label.textContent = steps[step].title;
    };
    const frame = () => {
        if (t() - stepAt > 5.5) next();
        const w = canvas.clientWidth, h = canvas.clientHeight;
        const k = Math.min(2, window.devicePixelRatio || 1);
        canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
        const g = canvas.getContext('2d');
        g.setTransform(1, 0, 0, 1, 0, 0);
        g.clearRect(0, 0, canvas.width, canvas.height);
        const bh = canvas.height * 0.92, bw = bh * a.rig.size[0] / a.rig.size[1];
        const cx = canvas.width / 2, top = canvas.height - bh;
        const gap = pair ? 0.55 : 1.15;
        const entries = [
            { puppet: a, box: { x: cx - bw * (0.5 + gap / 2), y: top, width: bw, height: bh }, mirror: false, partner: 1 },
            { puppet: b, box: { x: cx - bw * (0.5 - gap / 2), y: top, width: bw, height: bh }, mirror: true, partner: 0 },
        ];
        drawScene(g, entries, poseScene(entries, t(), { idle: settings().idle }), [1, 0]);
        raf = requestAnimationFrame(frame);
    };
    demo = { close: () => { cancelAnimationFrame(raf); wrap.remove(); demo = null; } };
    wrap.querySelector('.paperdoll-demo-close').addEventListener('click', () => demo?.close());
    next();
    frame();
}

/* ---- settings ------------------------------------------------------------------------------------------------------- */

async function addSettings() {
    const html = await (await fetch(`${BASE}settings.html`)).text();
    const host = document.getElementById('extensions_settings2') || document.getElementById('extensions_settings');
    const wrap = document.createElement('div');
    wrap.innerHTML = html;
    host.append(...wrap.childNodes);
    const s = settings();
    const $ = (sel) => document.querySelector(`#paperdoll_settings ${sel}`);
    const bindCheck = (sel, key, after) => {
        const el = $(sel);
        el.checked = Boolean(s[key]);
        el.addEventListener('change', () => { settings()[key] = el.checked; save(); after?.(); });
    };
    bindCheck('#paperdoll_enabled', 'enabled', () => { stage?.scheduleSync(0); });
    bindCheck('#paperdoll_faces', 'faces', () => { forgetRigs(); stage?.stop(); stage?.start(); });
    bindCheck('#paperdoll_pairs', 'pairClips', () => stage?.scheduleSync(0));
    bindCheck('#paperdoll_tags', 'soloTags');
    bindCheck('#paperdoll_debug', 'debug');
    const idle = $('#paperdoll_idle');
    idle.value = String(s.idle);
    $('#paperdoll_idle_value').textContent = `${Math.round(s.idle * 100)}%`;
    idle.addEventListener('input', () => {
        settings().idle = Number(idle.value);
        $('#paperdoll_idle_value').textContent = `${Math.round(Number(idle.value) * 100)}%`;
        save();
    });
    const folder = $('#paperdoll_rigfolder');
    folder.value = s.rigFolder;
    folder.addEventListener('change', () => { settings().rigFolder = folder.value; folder.value = settings().rigFolder; save(); forgetRigs(); stage?.scheduleSync(0); });
    $('#paperdoll_reload').addEventListener('click', () => { forgetRigs(); stage?.stop(); stage?.start(); setTimeout(showStatus, 400); });
    $('#paperdoll_demo').addEventListener('click', () => toggleDemo());
    $('#paperdoll_status_btn').addEventListener('click', showStatus);
    $('#paperdoll_clips').textContent = clipSummary();
    $('#paperdoll_animator').addEventListener('click', () => window.open(`${BASE}animator.html`, '_blank', 'noopener'));
    const file = $('#paperdoll_import');
    file.addEventListener('change', async () => {
        const f = file.files?.[0];
        file.value = '';
        if (!f) return;
        let raw;
        try { raw = JSON.parse(await f.text()); } catch { toastr.error(`${f.name} is not a clip file.`, 'Paperdoll'); return; }
        const problem = keepClip(raw);
        if (problem) toastr.error(`${f.name}: ${problem}`, 'Paperdoll');
        else toastr.success(`Added the clip from ${f.name}.`, 'Paperdoll');
    });
    renderMyClips();
}

function statusText() {
    const lines = [...(stage?.status?.lines || [])];
    if (!lines.length) lines.push('Nobody on WorldKit\'s stage yet. Turn on WorldKit\'s scene sprites and start a scene.');
    if (clipProblems.length) lines.push(`Clip notes: ${clipProblems.join(' ')}`);
    return lines.join('\n');
}

function showStatus() {
    const el = document.querySelector('#paperdoll_settings #paperdoll_status');
    if (el) el.textContent = statusText();
}

/* ---- slash commands ------------------------------------------------------------------------------------------------- */

function addCommands() {
    const c = ctx();
    if (!c.SlashCommandParser || !c.SlashCommand) return;
    const named = (name, description, required = false) => c.SlashCommandNamedArgument.fromProps({ name, description, typeList: [c.ARGUMENT_TYPE.STRING], isRequired: required });
    c.SlashCommandParser.addCommandObject(c.SlashCommand.fromProps({
        name: 'paperdoll-play',
        helpString: 'Plays a Paperdoll clip on a rigged character on the stage. <code>/paperdoll-play clip=wave who=Elowen</code>, or with a partner: <code>/paperdoll-play clip=hug who=Elowen with=Rowan</code>.',
        namedArgumentList: [named('clip', 'clip name, e.g. wave, dance, hug, hold_hands', true), named('who', 'character on the stage'), named('with', 'partner on the stage, for a pair clip')],
        callback: async (args) => {
            if (!stage) return 'Paperdoll is not running.';
            if (args.with) {
                const clip = findClip(clips, args.clip, { paired: true });
                if (!clip) return `No pair clip called ${args.clip}.`;
                return stage.playPair(args.who || '', args.with, clip) ? `Playing ${clip.title} for a minute.` : 'Both need a rig and to be on the stage.';
            }
            const clip = findClip(clips, args.clip, { paired: false });
            if (!clip) return `No solo clip called ${args.clip}.`;
            const who = stage.playSolo(args.who || '', clip);
            return who ? `${who}: ${clip.title}.` : `${args.who || 'Nobody'} is not on the stage with a rig; it plays when they appear.`;
        },
    }));
    c.SlashCommandParser.addCommandObject(c.SlashCommand.fromProps({
        name: 'paperdoll-stop',
        helpString: 'Stops every Paperdoll clip and any test pair.',
        callback: async () => { stage?.stopAll(); return 'Stopped.'; },
    }));
    c.SlashCommandParser.addCommandObject(c.SlashCommand.fromProps({
        name: 'paperdoll-status',
        helpString: 'Says who on the stage has a rig and what each puppet is doing.',
        callback: async () => statusText(),
    }));
}

/* ---- start ---------------------------------------------------------------------------------------------------------- */

(async function init() {
    const loaded = await loadClips(BASE);
    builtIn = loaded.clips;
    clipProblems = loaded.problems;
    rebuildClips();
    if (clipProblems.length) console.warn(LOG, clipProblems.join('\n'));
    try { await addSettings(); } catch (err) { console.error(LOG, 'settings failed', err); }
    addCommands();
    listenToAnimator();
    stage = new Stage({ settings, clips: () => clips, log });
    stage.start();
    const { eventSource, eventTypes } = ctx();
    eventSource.on(eventTypes.CHARACTER_MESSAGE_RENDERED, (id) => onMessage(id));
    eventSource.on(eventTypes.CHAT_CHANGED, () => { playedFor.clear(); lastMessageSeen = (ctx().chat || []).length - 1; stage?.scheduleSync(0); });
    lastMessageSeen = (ctx().chat || []).length - 1;
    console.log(LOG, `ready: ${clips.length} clips`);
})();
