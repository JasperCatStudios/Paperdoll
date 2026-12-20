/**
 * Paperdoll on WorldKit's scene stage. WorldKit draws each person as a .wk-sprite holder with one <img> inside
 * (#worldkit-sprite-stage). For anyone whose sprite folder has a rig/ folder, Paperdoll hides that picture and draws
 * the puppet on a canvas in its place; everything WorldKit sets on the holder (spot, size, dimming, stepping forward,
 * the mark over the head) keeps working. Two rigged people in a WorldKit pair whose action has a clip ([hug:Elowen])
 * share one canvas so an arm can pass behind the other's back. Without a rig, or without a clip, WorldKit's pictures
 * show exactly as before.
 *
 * WorldKit is not changed. Paperdoll reads the stage, and, where WorldKit's sprite module can be reached, its report
 * of who is paired with whom.
 */

import { Puppet, poseScene, drawScene, faceOverlay } from './scene.js';
import { findClip } from './rig-core.js';
import { rigFor, rigUrl, loadPicture } from './loader.js';
import { pairLabel } from './tags.js';

const STAGE_ID = 'worldkit-sprite-stage';
const HIDDEN_CLASS = 'paperdoll-hidden';
const now = () => performance.now() / 1000;

let worldkitSprites = null; // WorldKit's scene-sprites module, once found
let lookedForWorldKit = false;

/** WorldKit's own sprite module, if WorldKit is installed with scene sprites, for its pair report. */
async function findWorldKit() {
    if (lookedForWorldKit) return worldkitSprites;
    lookedForWorldKit = true;
    try {
        const list = await (await fetch('/api/extensions/discover')).json();
        for (const ext of Array.isArray(list) ? list : []) {
            const name = String(ext?.name ?? '');
            if (!/worldkit/i.test(name)) continue;
            try {
                const mod = await import(`/scripts/extensions/${name.split('/').map(encodeURIComponent).join('/')}/src/scene-sprites.js`);
                if (typeof mod.spriteReport === 'function') { worldkitSprites = mod; break; }
            } catch { /* that WorldKit has no scene sprites */ }
        }
    } catch { /* discover not available: work from the stage alone */ }
    return worldkitSprites;
}

/** The sprite folder of a picture WorldKit shows: /characters/<folder>/<file>?t=... */
export function folderOfSrc(src) {
    try {
        const path = new URL(src, location.href).pathname;
        const m = /^\/characters\/(.+)\/[^/]+$/.exec(path);
        return m ? m[1].split('/').map(decodeURIComponent).join('/') : '';
    } catch {
        return '';
    }
}

function dpr() {
    return Math.min(2, window.devicePixelRatio || 1);
}

function sizeCanvas(canvas, w, h) {
    const k = dpr();
    const pw = Math.max(1, Math.round(w * k)), ph = Math.max(1, Math.round(h * k));
    if (canvas.width !== pw) canvas.width = pw;
    if (canvas.height !== ph) canvas.height = ph;
    return k;
}

export class Stage {
    /**
     * @param {{ settings: () => object, clips: () => object[], log?: (...a: any[]) => void }} opts
     */
    constructor(opts) {
        this.opts = opts;
        this.people = new Map(); // holder id -> person
        this.pairs = new Map(); // "lead|follow" -> pair
        this.forced = null; // { lead, follow, clip, until } from /paperdoll-play with=
        this.queue = new Map(); // lower-case name -> solo clip waiting for its person to be on the stage
        this.observer = null;
        this.bodyObserver = null;
        this.raf = 0;
        this.syncTimer = 0;
        this.running = false;
        this.status = { lines: [] };
    }

    start() {
        if (this.running) return;
        this.running = true;
        this.bodyObserver = new MutationObserver(() => this.watchStage());
        this.bodyObserver.observe(document.body, { childList: true });
        this.watchStage();
        document.addEventListener('visibilitychange', this.onVisible = () => this.kick());
    }

    stop() {
        this.running = false;
        this.bodyObserver?.disconnect();
        this.observer?.disconnect();
        this.observer = null;
        cancelAnimationFrame(this.raf);
        this.raf = 0;
        document.removeEventListener('visibilitychange', this.onVisible);
        for (const id of [...this.people.keys()]) this.release(id);
        for (const key of [...this.pairs.keys()]) this.dropPair(key);
    }

    watchStage() {
        const stage = document.getElementById(STAGE_ID);
        if (stage && stage !== this.stageEl) {
            this.observer?.disconnect();
            this.stageEl = stage;
            this.observer = new MutationObserver(() => this.scheduleSync());
            this.observer.observe(stage, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'data-expression', 'class', 'style', 'title'] });
            findWorldKit().then(() => this.scheduleSync());
        } else if (!stage && this.stageEl) {
            this.observer?.disconnect();
            this.observer = null;
            this.stageEl = null;
            for (const id of [...this.people.keys()]) this.release(id);
            for (const key of [...this.pairs.keys()]) this.dropPair(key);
        }
        this.scheduleSync();
    }

    scheduleSync(ms = 40) {
        clearTimeout(this.syncTimer);
        this.syncTimer = setTimeout(() => this.sync().catch(err => this.opts.log?.('sync failed', err)), ms);
    }

    /** Matches the stage's holders to rigs and pairs. Runs after every change WorldKit makes to the stage. */
    async sync() {
        const s = this.opts.settings();
        const stage = this.stageEl;
        if (!stage || !s.enabled) {
            for (const id of [...this.people.keys()]) this.release(id);
            for (const key of [...this.pairs.keys()]) this.dropPair(key);
            this.status = { lines: s.enabled ? ['WorldKit is not showing sprites right now.'] : ['Paperdoll is off.'] };
            return;
        }
        const report = worldkitSprites?.spriteReport?.() || null;
        const shown = new Map((report?.shown || []).map(x => [x.id, x]));
        const holders = [...stage.querySelectorAll('.wk-sprite')].filter(h => !h.classList.contains('wk-sprite-leaving') && h.dataset.id);
        const seen = new Set();
        const lines = [];
        for (const holder of holders) {
            const id = holder.dataset.id;
            const img = holder.querySelector('.wk-sprite-body img');
            if (!img) continue;
            seen.add(id);
            const info = shown.get(id);
            const name = info?.name || String(holder.title || '').split(': ')[0] || id;
            const folder = info?.folder || folderOfSrc(img.getAttribute('src') || '');
            const base = folder ? rigUrl(folder, s.rigFolder || 'rig') : '';
            const loaded = base ? await rigFor(base) : null;
            if (!this.stageEl) return;
            if (!loaded?.rig) {
                if (loaded?.problems?.length) lines.push(`${name}: rig folder found but not usable: ${loaded.problems[0]}`);
                else lines.push(`${name}: no rig (looked in ${folder || 'no folder'}/${s.rigFolder || 'rig'}/), shows WorldKit's picture.`);
                this.release(id);
                continue;
            }
            let person = this.people.get(id);
            if (!person || person.base !== base) {
                if (person) this.release(id);
                person = { id, name, holder, img, base, puppet: new Puppet(loaded.rig, loaded.images, { seed: this.people.size * 2.3 + 1 }), mask: loaded.mask, canvas: null, faceSrc: '', mode: '' };
                this.people.set(id, person);
            }
            person.holder = holder;
            person.img = img;
            person.name = name;
            person.label = holder.dataset.expression || '';
            person.mirror = /scaleX\(\s*-1\s*\)/.test(img.style.transform || '');
            person.pair = info?.pair || null;
            const src = img.getAttribute('src') || '';
            if (!pairLabel(person.label) && src !== person.faceSrc) {
                person.faceSrc = src;
                this.updateFace(person, src, s);
            }
            lines.push(`${name}: puppet from ${folder}/${s.rigFolder || 'rig'}/ (${loaded.rig.parts.length} parts)${loaded.problems.length ? `, with notes: ${loaded.problems.join(' ')}` : ''}.`);
        }
        for (const id of [...this.people.keys()]) if (!seen.has(id)) this.release(id);

        this.syncPairs(s, lines);
        for (const person of this.people.values()) {
            if (person.mode === 'pair') continue;
            this.showSolo(person);
            const waiting = this.queue.get(person.name.toLowerCase());
            if (waiting) {
                this.queue.delete(person.name.toLowerCase());
                person.puppet.play(waiting, 'solo', now());
            }
        }
        this.status = { lines };
        this.kick();
    }

    async updateFace(person, src, s) {
        if (!s.faces) { person.puppet.face = null; return; }
        const pic = await loadPicture(src);
        if (person.faceSrc !== src) return;
        person.puppet.face = pic ? faceOverlay((w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }), person.puppet.rig, pic, person.mask) : null;
    }

    /** Works out who is paired, from WorldKit's report or the pair pictures' labels, and gives each pair a canvas. */
    syncPairs(s, lines) {
        const wanted = new Map();
        const byName = new Map([...this.people.values()].map(p => [p.name.toLowerCase(), p]));
        const clips = this.opts.clips();
        const consider = (lead, follow, action, why) => {
            if (!lead || !follow || lead === follow) return;
            const clip = findClip(clips, action, { paired: true });
            if (!clip) { lines.push(`${lead.name} and ${follow.name}: no clip for "${action}", so WorldKit's pair pictures show.`); return; }
            wanted.set(`${lead.id}|${follow.id}`, { lead, follow, clip, why });
        };
        if (this.forced && this.forced.until > now()) {
            consider(this.people.get(this.forced.lead), this.people.get(this.forced.follow), this.forced.clip.name, 'a test command');
        } else this.forced = null;
        if (s.pairClips) {
            for (const p of this.people.values()) {
                if (p.pair?.role === 'lead') consider(p, byName.get(String(p.pair.with).toLowerCase()), p.pair.action, 'a pair tag');
                else if (!p.pair) {
                    const lab = pairLabel(p.label);
                    if (lab?.role !== 'lead') continue;
                    const partner = [...this.people.values()].find(q => q !== p && pairLabel(q.label)?.action === lab.action && pairLabel(q.label)?.role === 'follow');
                    consider(p, partner, lab.action, 'a pair tag');
                }
            }
        }
        const taken = new Set();
        for (const [key, want] of wanted) {
            if (taken.has(want.lead.id) || taken.has(want.follow.id)) { wanted.delete(key); continue; }
            taken.add(want.lead.id); taken.add(want.follow.id);
        }
        for (const key of [...this.pairs.keys()]) if (!wanted.has(key)) this.dropPair(key);
        for (const [key, want] of wanted) {
            let pair = this.pairs.get(key);
            if (!pair) {
                const canvas = document.createElement('canvas');
                canvas.className = 'paperdoll-pair-canvas';
                this.stageEl.append(canvas);
                pair = { key, canvas };
                this.pairs.set(key, pair);
            }
            Object.assign(pair, want);
            for (const p of [want.lead, want.follow]) {
                p.mode = 'pair';
                p.canvas?.remove();
                p.canvas = null;
                p.img.classList.add(HIDDEN_CLASS);
            }
            const t = now();
            want.lead.puppet.play(want.clip, 'lead', t);
            want.follow.puppet.play(want.clip, 'follow', t);
            lines.push(`${want.lead.name} and ${want.follow.name}: playing ${want.clip.title} together (from ${want.why}).`);
        }
    }

    dropPair(key) {
        const pair = this.pairs.get(key);
        if (!pair) return;
        pair.canvas.remove();
        this.pairs.delete(key);
        for (const p of [pair.lead, pair.follow]) {
            if (!p) continue;
            p.mode = '';
            if (p.puppet.role !== 'solo') p.puppet.stop(now());
        }
    }

    showSolo(person) {
        person.mode = 'solo';
        if (!person.canvas || !person.canvas.isConnected || person.canvas.parentElement !== person.holder) {
            person.canvas?.remove();
            const c = document.createElement('canvas');
            c.className = 'paperdoll-canvas';
            person.holder.append(c);
            person.canvas = c;
        }
        person.img.classList.add(HIDDEN_CLASS);
    }

    /** Gives a person back to WorldKit's picture. */
    release(id) {
        const p = this.people.get(id);
        if (!p) return;
        p.canvas?.remove();
        p.img?.classList.remove(HIDDEN_CLASS);
        this.people.delete(id);
        for (const [key, pair] of this.pairs) if (pair.lead === p || pair.follow === p) this.dropPair(key);
    }

    /** Plays a solo clip on someone by name now, or when they next appear. */
    playSolo(name, clip) {
        const key = String(name ?? '').toLowerCase();
        const person = [...this.people.values()].find(p => p.name.toLowerCase() === key) || (!key ? [...this.people.values()][0] : null);
        if (person && person.mode !== 'pair') {
            person.puppet.play(clip, 'solo', now());
            this.kick();
            return person.name;
        }
        if (key) this.queue.set(key, clip);
        return '';
    }

    /** Pairs two people for a clip for a minute (a test without a WorldKit pair tag). */
    playPair(leadName, followName, clip) {
        const find = (n) => [...this.people.values()].find(p => p.name.toLowerCase() === String(n).toLowerCase());
        const lead = find(leadName), follow = find(followName);
        if (!lead || !follow) return false;
        this.forced = { lead: lead.id, follow: follow.id, clip, until: now() + 60 };
        this.scheduleSync(0);
        return true;
    }

    stopAll() {
        this.forced = null;
        this.queue.clear();
        const t = now();
        for (const p of this.people.values()) p.puppet.stop(t);
        this.scheduleSync(0);
    }

    kick() {
        if (!this.raf && this.running && !document.hidden && (this.people.size || this.pairs.size)) {
            this.raf = requestAnimationFrame(() => this.frame());
        }
    }

    frame() {
        this.raf = 0;
        if (!this.running || document.hidden || !this.stageEl) return;
        const s = this.opts.settings();
        const reduced = this.stageEl.classList.contains('wk-reduced') || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const opts = { idle: reduced ? 0 : Number(s.idle ?? 1) };
        const t = now();
        for (const p of this.people.values()) {
            if (p.mode !== 'solo' || !p.canvas) continue;
            this.drawSolo(p, t, opts);
        }
        for (const pair of this.pairs.values()) this.drawPair(pair, t, opts);
        if (this.people.size || this.pairs.size) this.raf = requestAnimationFrame(() => this.frame());
    }

    drawSolo(p, t, opts) {
        // The canvas is twice the holder's width (see style.css) so a raised arm is not cut off at the holder's edge.
        const w = p.holder.clientWidth, h = p.holder.clientHeight;
        if (!w || !h) return;
        const k = sizeCanvas(p.canvas, w * 2, h * 1.25);
        const ctx = p.canvas.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, p.canvas.width, p.canvas.height);
        const entries = [{ puppet: p.puppet, box: { x: (w / 2) * k, y: h * 0.25 * k, width: w * k, height: h * k }, mirror: p.mirror }];
        drawScene(ctx, entries, poseScene(entries, t, opts));
    }

    drawPair(pair, t, opts) {
        const stageBox = this.stageEl.getBoundingClientRect();
        const c = pair.canvas;
        const k = sizeCanvas(c, stageBox.width, stageBox.height);
        const box = (p) => {
            const r = p.holder.getBoundingClientRect();
            return { x: (r.left - stageBox.left) * k, y: (r.top - stageBox.top) * k, width: r.width * k, height: r.height * k };
        };
        const a = box(pair.lead), b = box(pair.follow);
        const leadLeft = a.x + a.width / 2 <= b.x + b.width / 2;
        const facesRight = (p) => p.puppet.rig.facing === 'right';
        const entries = [
            { puppet: pair.lead.puppet, box: a, mirror: leadLeft ? !facesRight(pair.lead) : facesRight(pair.lead), partner: 1 },
            { puppet: pair.follow.puppet, box: b, mirror: leadLeft ? facesRight(pair.follow) : !facesRight(pair.follow), partner: 0 },
        ];
        const z = (p) => Number(p.holder.style.zIndex) || 1;
        c.style.zIndex = String(Math.max(z(pair.lead), z(pair.follow)));
        c.style.filter = getComputedStyle(pair.lead.holder).filter;
        const ctx = c.getContext('2d');
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, c.width, c.height);
        // The lead is drawn in front; its arm goes behind the partner where the clip says so.
        drawScene(ctx, entries, poseScene(entries, t, opts), [1, 0]);
    }

    names() {
        return [...this.people.values()].map(p => p.name);
    }
}
