/**
 * The animator page in jsdom: it loads the demo, opens a built-in pair clip, turns a bone by dragging, saves the clip
 * and sends it to a listening "SillyTavern". Skipped without jsdom and @napi-rs/canvas (see stage-dom.test.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const tryRequire = (name, bases) => {
    for (const base of bases.filter(Boolean)) { try { return createRequire(join(base, 'x.js'))(name); } catch { /* next */ } }
    return null;
};
const jsdom = tryRequire('jsdom', [process.env.NODE_DOM, join(root, 'node_modules'), '/tmp/domtest/node_modules']);
const napi = tryRequire('@napi-rs/canvas', [process.env.NODE_CANVAS, join(root, 'node_modules'), '/opt/node-tools/node_modules']);
const wait = (ms) => new Promise(r => setTimeout(r, ms));

test('the animator loads, edits a pair clip by dragging, saves and sends it', { skip: (!jsdom || !napi) && 'needs jsdom and @napi-rs/canvas' }, async () => {
    const html = readFileSync(join(root, 'animator.html'), 'utf8').replace(/<script[^>]*><\/script>/, '');
    const BASE = 'http://localhost:8000/scripts/extensions/third-party/Paperdoll/';
    const dom = new jsdom.JSDOM(html, { url: `${BASE}animator.html`, pretendToBeVisual: true });
    const { window } = dom;
    for (const k of ['window', 'document', 'getComputedStyle', 'HTMLElement', 'Option']) globalThis[k] = window[k];
    globalThis.location = window.location;
    let frames = 0;
    let running = true;
    globalThis.requestAnimationFrame = (fn) => { if (running) setTimeout(() => { frames++; fn(performance.now()); }, 16); };
    window.BroadcastChannel = globalThis.BroadcastChannel;
    window.HTMLDialogElement.prototype.showModal ||= function () { this.open = true; };
    const fileFor = (url) => {
        const u = new URL(url, `${BASE}animator.html`);
        if (!u.pathname.startsWith('/scripts/extensions/third-party/Paperdoll/')) return null;
        return join(root, decodeURIComponent(u.pathname.slice('/scripts/extensions/third-party/Paperdoll/'.length)));
    };
    globalThis.fetch = async (url) => {
        const f = fileFor(url);
        if (!f || !existsSync(f)) return { ok: false, status: 404, json: async () => { throw new Error('404'); } };
        return { ok: true, status: 200, json: async () => JSON.parse(readFileSync(f, 'utf8')) };
    };
    globalThis.Image = class {
        set src(url) {
            const f = fileFor(url);
            napi.loadImage(f && existsSync(f) ? readFileSync(f) : Buffer.alloc(0)).then(img => {
                this.img = img; this.width = img.width; this.height = img.height; this.naturalWidth = img.width; this.naturalHeight = img.height; this.onload?.();
            }, () => this.onerror?.());
        }
    };
    const real = new WeakMap();
    window.HTMLCanvasElement.prototype.getContext = function () {
        let r = real.get(this);
        if (!r || r.w !== this.width || r.h !== this.height) { r = { c: napi.createCanvas(this.width || 1, this.height || 1), w: this.width, h: this.height }; real.set(this, r); }
        const g = r.c.getContext('2d');
        const draw = g.drawImage.bind(g);
        g.drawImage = (img, ...rest) => draw(img?.img || real.get(img)?.c || img, ...rest);
        return g;
    };
    const stage = window.document.getElementById('stage');
    Object.defineProperty(stage, 'clientWidth', { get: () => 900 });
    Object.defineProperty(stage, 'clientHeight', { get: () => 600 });
    stage.getBoundingClientRect = () => ({ left: 0, top: 0, width: 900, height: 600, right: 900, bottom: 600 });
    stage.setPointerCapture = () => {};
    const saved = [];
    globalThis.URL.createObjectURL = (blob) => { saved.push(blob); return 'blob:x'; };
    globalThis.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = function () {};

    await import('../src/animator.js');
    await wait(400);
    const $ = (s) => window.document.querySelector(s);
    assert.match($('.who[data-who="0"] .who-src').textContent, /demo/);
    assert.ok(frames > 2, 'it draws');

    const sel = $('#sel-builtin');
    assert.ok([...sel.options].some(o => o.value === 'side_hug.json'), 'built-in clips are listed');
    sel.value = 'side_hug.json';
    sel.dispatchEvent(new window.Event('change'));
    await wait(200);
    assert.equal($('input[name="kind"][value="pair"]').checked, true);
    assert.equal($('input[name="role"][value="lead"]').checked, true);

    // Drag on the stage turns the picked bone (the far upper arm) in the key at 0 s.
    const before = Number($('input[data-chan="upper_arm_L"]').value);
    const ev = (type, x, y) => Object.assign(new window.MouseEvent(type, { clientX: x, clientY: y, bubbles: true }), { pointerId: 1 });
    stage.dispatchEvent(ev('pointerdown', 470, 200));
    stage.dispatchEvent(ev('pointermove', 520, 120));
    stage.dispatchEvent(ev('pointerup', 520, 120));
    await wait(100);
    const after = Number($('input[data-chan="upper_arm_L"]').value);
    assert.notEqual(after, before, 'the bone turned');
    assert.match($('#key-title').textContent, /Key at 0.00 s/);

    // Layers: put the partner's far forearm over the lead from 0 s.
    $('input[name="role"][value="follow"]').checked = true;
    $('input[name="role"][value="follow"]').dispatchEvent(new window.Event('change'));
    const row = [...window.document.querySelectorAll('#layers .layer')].find(r => /arm far lower/.test(r.textContent));
    row.querySelector('select').value = 'over_partner';
    row.querySelector('select').dispatchEvent(new window.Event('change'));

    $('#btn-save').click();
    await wait(50);
    assert.equal(saved.length, 1);
    const clip = JSON.parse(await saved[0].text());
    assert.equal(clip.clip, 'side_hug');
    assert.ok(Math.abs(clip.lead.find(k => k.t === 0).upper_arm_L - after) < 0.01);
    assert.equal(clip.follow.find(k => k.t === 0).layers.arm_far_lower, 'over_partner');

    // Send: a listening Paperdoll answers.
    const st = new BroadcastChannel('paperdoll');
    st.onmessage = (m) => { if (m.data?.type === 'clip') st.postMessage({ type: 'clip-saved', name: m.data.clip.clip, ok: true }); };
    $('#btn-send').click();
    await wait(300);
    st.close();
    assert.match($('#msg').textContent, /now has "side_hug"/);

    // Undo goes back.
    $('#btn-undo').click();
    await wait(50);
    running = false;
    await wait(50);
    window.close();
});
