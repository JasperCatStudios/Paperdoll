/**
 * Paperdoll on a fake WorldKit stage in jsdom: two people with the demo rig, then a WorldKit pair, then a person
 * without a rig. Pictures and drawing go through @napi-rs/canvas so the canvases really draw. Skipped when jsdom or
 * @napi-rs/canvas is missing (set NODE_DOM / NODE_CANVAS to a node_modules that has them).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tryRequire = (name, bases) => {
    for (const base of bases.filter(Boolean)) {
        try { return createRequire(join(base, 'x.js'))(name); } catch { /* next */ }
    }
    return null;
};
const jsdom = tryRequire('jsdom', [process.env.NODE_DOM, join(root, 'node_modules'), '/tmp/domtest/node_modules']);
const napi = tryRequire('@napi-rs/canvas', [process.env.NODE_CANVAS, join(root, 'node_modules'), '/opt/node-tools/node_modules']);
const skip = (!jsdom || !napi) && 'needs jsdom and @napi-rs/canvas';

const wait = (ms) => new Promise(r => setTimeout(r, ms));

function setup() {
    const dom = new jsdom.JSDOM('<!doctype html><html><body><div id="worldkit-sprite-stage"></div></body></html>', { url: 'http://localhost:8000/', pretendToBeVisual: true });
    const { window } = dom;
    for (const k of ['window', 'document', 'MutationObserver', 'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'HTMLElement']) globalThis[k] = window[k];
    globalThis.location = window.location;
    globalThis.performance = globalThis.performance || window.performance;
    // Pictures: served from the repository's demo folder as if it were a SillyTavern sprite folder "Pip".
    const fileFor = (url) => {
        const p = decodeURIComponent(new URL(url, 'http://localhost:8000/').pathname);
        let m = /^\/characters\/(Pip|Ash)\/rig\/(.+)$/.exec(p);
        if (m) return m[1] === 'Pip' ? join(root, 'demo', 'rig', m[2]) : null;
        m = /^\/characters\/(Pip|Ash)\/(.+)$/.exec(p);
        if (m) return join(root, 'demo', 'expressions', m[2].replace(/^hug_.*$/, 'neutral.png'));
        return null;
    };
    globalThis.fetch = async (url) => {
        const f = fileFor(url);
        if (!f || !existsSync(f)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
        return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(f, 'utf8')) };
    };
    globalThis.Image = class {
        set src(url) {
            this._src = url;
            const f = fileFor(url);
            napi.loadImage(f && existsSync(f) ? readFileSync(f) : Buffer.alloc(0)).then(img => {
                this.img = img; this.naturalWidth = img.width; this.naturalHeight = img.height; this.width = img.width; this.height = img.height; this.onload?.();
            }, () => this.onerror?.());
        }
        get src() { return this._src; }
    };
    // Canvases draw for real through @napi-rs/canvas, at whatever size the element has when drawn.
    const real = new WeakMap();
    window.HTMLCanvasElement.prototype.getContext = function () {
        let r = real.get(this);
        if (!r || r.width !== this.width || r.height !== this.height) {
            const c = napi.createCanvas(this.width || 1, this.height || 1);
            r = { c, width: this.width, height: this.height };
            real.set(this, r);
        }
        const g = r.c.getContext('2d');
        const draw = g.drawImage.bind(g);
        g.drawImage = (img, ...rest) => draw(img?.img || (real.get(img)?.c) || img, ...rest);
        return g;
    };
    window.HTMLCanvasElement.prototype.paintedPixels = function () {
        const r = real.get(this);
        if (!r) return 0;
        const d = r.c.getContext('2d').getImageData(0, 0, r.width, r.height).data;
        let n = 0;
        for (let i = 3; i < d.length; i += 4) if (d[i] > 0) n++;
        return n;
    };
    return window;
}

function holder(stage, { id, name, src, label, left, z = 1 }) {
    const h = document.createElement('div');
    h.className = 'wk-sprite';
    h.dataset.id = id;
    h.dataset.expression = label;
    h.title = `${name}: ${label}`;
    h.style.zIndex = String(z);
    const body = document.createElement('div');
    body.className = 'wk-sprite-body';
    const img = document.createElement('img');
    img.setAttribute('src', src);
    body.append(img);
    h.append(body);
    Object.defineProperty(h, 'clientWidth', { get: () => 208 });
    Object.defineProperty(h, 'clientHeight', { get: () => 304 });
    h.getBoundingClientRect = () => ({ left, top: 100, width: 208, height: 304, right: left + 208, bottom: 404 });
    stage.append(h);
    return h;
}

test('puppets replace rigged pictures, pair up on a pair label, and leave others alone', { skip }, async () => {
    setup();
    const { Stage } = await import('../src/stage.js');
    const { readClip } = await import('../src/rig-core.js');
    const clips = JSON.parse(readFileSync(join(root, 'clips', 'index.json'), 'utf8')).clips
        .map(f => readClip(JSON.parse(readFileSync(join(root, 'clips', f), 'utf8'))).clip);
    const stageEl = document.getElementById('worldkit-sprite-stage');
    stageEl.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1200, height: 600, right: 1200, bottom: 600 });
    const settings = { enabled: true, faces: true, idle: 1, pairClips: true, soloTags: true, rigFolder: 'rig' };
    const a = holder(stageEl, { id: 'c1', name: 'Pip', src: '/characters/Pip/joy.png?t=1', label: 'joy', left: 300 });
    const b = holder(stageEl, { id: 'c2', name: 'Pip Two', src: '/characters/Pip/neutral.png?t=1', label: 'neutral', left: 520 });
    const ash = holder(stageEl, { id: 'c3', name: 'Ash', src: '/characters/Ash/neutral.png?t=1', label: 'neutral', left: 800 });

    const stage = new Stage({ settings: () => settings, clips: () => clips });
    stage.start();
    await wait(300);
    const canvasA = a.querySelector('canvas.paperdoll-canvas');
    assert.ok(canvasA, 'Pip got a puppet canvas');
    assert.ok(a.querySelector('img').classList.contains('paperdoll-hidden'), "Pip's picture is hidden");
    assert.equal(ash.querySelector('canvas'), null, 'Ash has no rig and keeps the picture');
    assert.equal(ash.querySelector('img').classList.contains('paperdoll-hidden'), false);
    assert.ok(canvasA.paintedPixels() > 2000, 'the puppet is drawn');
    assert.ok(stage.people.get('c1').puppet.face, "the joy sprite's face is laid on the puppet");
    assert.ok(stage.status.lines.some(l => /Ash: no rig/.test(l)), stage.status.lines.join('\n'));

    // A solo tag clip.
    const dance = clips.find(c => c.name === 'dance');
    assert.equal(stage.playSolo('Pip', dance), 'Pip');
    assert.equal(stage.people.get('c1').puppet.clip?.name, 'dance');

    // WorldKit pairs them for [hug:Pip Two]: the pair half labels appear.
    a.dataset.expression = 'hug_lead_right';
    a.querySelector('img').setAttribute('src', '/characters/Pip/hug_lead_right.png');
    b.dataset.expression = 'hug_follow_left';
    b.querySelector('img').setAttribute('src', '/characters/Pip/hug_follow_left.png');
    await wait(300);
    const pairCanvas = stageEl.querySelector('canvas.paperdoll-pair-canvas');
    assert.ok(pairCanvas, 'the pair shares one canvas');
    assert.equal(a.querySelector('canvas.paperdoll-canvas'), null, 'the solo canvas is gone');
    assert.equal(stage.people.get('c1').puppet.clip?.name, 'side_hug');
    assert.equal(stage.people.get('c2').puppet.role, 'follow');
    assert.ok(pairCanvas.paintedPixels() > 4000, 'both are drawn');

    // A kiss has no clip: WorldKit's pictures show.
    a.dataset.expression = 'kiss_lead_right';
    b.dataset.expression = 'kiss_follow_left';
    await wait(300);
    assert.equal(stageEl.querySelector('canvas.paperdoll-pair-canvas'), null);
    assert.ok(stage.status.lines.some(l => /no clip for "kiss"/.test(l)), stage.status.lines.join('\n'));

    // Turning Paperdoll off gives every picture back.
    settings.enabled = false;
    stage.scheduleSync(0);
    await wait(150);
    assert.equal(stageEl.querySelectorAll('canvas').length, 0);
    assert.equal(stageEl.querySelectorAll('img.paperdoll-hidden').length, 0);
    stage.stop();
});
