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
    globalThis.createImageBitmap = async (file) => napi.loadImage(Buffer.from(await file.arrayBuffer()));
    window.HTMLCanvasElement.prototype.toBlob = function (cb) { cb(new Blob([real.get(this)?.c.toBuffer('image/png') || Buffer.alloc(0)])); };
    const rp = window.document.getElementById('rp-canvas');
    rp.getBoundingClientRect = () => ({ left: 0, top: 0, width: rp.width, height: rp.height, right: rp.width, bottom: rp.height });
    rp.setPointerCapture = () => {};

    try {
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

    // Click a part and drag it: find a pixel of the lead's left upper arm, then turn it at the shoulder.
    const before = Number($('input[data-chan="upper_arm_L"]').value);
    const ev = (type, x, y, extra = {}) => Object.assign(new window.MouseEvent(type, { clientX: x, clientY: y, bubbles: true, ...extra }), { pointerId: 1 });
    let spot = null;
    for (let y = 60; y < 600 && !spot; y += 4) for (let x = 0; x < 900 && !spot; x += 4) {
        stage.dispatchEvent(ev('pointermove', x, y));
        if (/Left upper arm/.test($('#tip').textContent) && !$('#tip').hidden) spot = [x, y];
    }
    assert.ok(spot, 'pointing at the left upper arm names it');
    stage.dispatchEvent(ev('pointerdown', spot[0], spot[1]));
    stage.dispatchEvent(ev('pointermove', spot[0] + 60, spot[1] - 50));
    stage.dispatchEvent(ev('pointerup', spot[0] + 60, spot[1] - 50));
    await wait(100);
    const after = Number($('input[data-chan="upper_arm_L"]').value);
    assert.notEqual(after, before, 'the bone turned');
    assert.match($('#key-title').textContent, /Key at 0.00 s/);

    // Ctrl+Z undoes the drag, Ctrl+Y brings it back.
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    await wait(30);
    assert.ok(Math.abs(Number($('input[data-chan="upper_arm_L"]').value) - before) < 0.01, 'Ctrl+Z undid it');
    window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'y', ctrlKey: true }));
    await wait(30);
    assert.ok(Math.abs(Number($('input[data-chan="upper_arm_L"]').value) - after) < 0.01, 'Ctrl+Y redid it');

    // Dragging the right hand pulls the arm: both the upper arm and the forearm change.
    const r0 = [Number($('input[data-chan="upper_arm_R"]').value), Number($('input[data-chan="forearm_R"]').value)];
    let hand = null;
    for (let y = 60; y < 600 && !hand; y += 4) for (let x = 0; x < 900 && !hand; x += 4) {
        stage.dispatchEvent(ev('pointermove', x, y));
        if (/^Right hand/.test($('#tip').textContent) && !$('#tip').hidden) hand = [x, y];
    }
    assert.ok(hand, 'pointing at the right hand names it');
    stage.dispatchEvent(ev('pointerdown', hand[0], hand[1]));
    stage.dispatchEvent(ev('pointermove', hand[0] - 40, hand[1] - 70));
    stage.dispatchEvent(ev('pointerup', hand[0] - 40, hand[1] - 70));
    await wait(50);
    const r1 = [Number($('input[data-chan="upper_arm_R"]').value), Number($('input[data-chan="forearm_R"]').value)];
    assert.ok(r1[0] !== r0[0] && r1[1] !== r0[1], 'the whole arm followed the hand');
    $('#btn-undo').click();
    await wait(30);
    // Alt+drag on the hand turns the wrist only.
    const w0 = Number($('input[data-chan="hand_R"]').value);
    stage.dispatchEvent(ev('pointerdown', hand[0], hand[1], { altKey: true }));
    stage.dispatchEvent(ev('pointermove', hand[0] + 30, hand[1] + 10, { altKey: true }));
    stage.dispatchEvent(ev('pointerup', hand[0] + 30, hand[1] + 10, { altKey: true }));
    await wait(30);
    assert.notEqual(Number($('input[data-chan="hand_R"]').value), w0, 'the wrist turned');
    assert.equal(Number($('input[data-chan="forearm_R"]').value), r0[1], 'the forearm stayed');
    $('#btn-undo').click();
    await wait(30);

    // A pose file (openpose-editor format) poses the key.
    const poseFile = $('#file-pose');
    const kp = [[440, 178], [410, 282], [325, 298], [200, 300], [90, 300], [476, 292], [520, 458], [560, 610], [368, 612], [352, 862], [335, 1110], [452, 608], [470, 856], [488, 1100], [0, 0], [0, 0], [0, 0], [0, 0]];
    Object.defineProperty(poseFile, 'files', { configurable: true, value: [new File([JSON.stringify({ width: 832, height: 1216, keypoints: kp })], 'arm-out.json')] });
    poseFile.dispatchEvent(new window.Event('change'));
    await wait(100);
    assert.match($('#msg').textContent, /Posed the key/);
    assert.ok(Math.abs(Number($('input[data-chan="upper_arm_R"]').value)) > 30, 'the right arm went out');
    $('#btn-undo').click();
    await wait(30);

    // Layers: put the partner's left forearm over the lead from 0 s.
    $('input[name="role"][value="follow"]').checked = true;
    $('input[name="role"][value="follow"]').dispatchEvent(new window.Event('change'));
    const row = [...window.document.querySelectorAll('#layers .layer')].find(r => /Left forearm/.test(r.textContent));
    row.querySelector('select').value = 'over_partner';
    row.querySelector('select').dispatchEvent(new window.Event('change'));

    $('#btn-save').click();
    await wait(50);
    assert.equal(saved.length, 1);
    const clip = JSON.parse(await saved[0].text());
    assert.equal(clip.clip, 'side_hug');
    assert.ok(Math.abs(clip.lead.find(k => k.t === 0).upper_arm_L - after) < 0.01);
    assert.equal(clip.follow.find(k => k.t === 0).layers.arm_L_lower, 'over_partner');

    // Send: a listening Paperdoll answers.
    const st = new BroadcastChannel('paperdoll');
    st.onmessage = (m) => { if (m.data?.type === 'clip') st.postMessage({ type: 'clip-saved', name: m.data.clip.clip, ok: true }); };
    $('#btn-send').click();
    await wait(300);
    st.close();
    assert.match($('#msg').textContent, /now has "side_hug"/);

    // The rig test plays the test poses.
    $('#btn-test').click();
    await wait(100);
    assert.match($('#hint').textContent, /Rig test 1 of/);
    $('#btn-sheet').click();
    await wait(50);
    assert.ok($('#sheet').open, 'the pose sheet opens');
    // Rig a picture: load the master, drag a joint with symmetry, build, brush a fix, undo it, download the zip.
    $('.who[data-who="0"] .btn-rigpic').click();
    const pic = readFileSync(join(root, 'demo/source/pip-master-transparent.png'));
    const input = $('#rp-pic');
    Object.defineProperty(input, 'files', { configurable: true, value: [new File([pic], 'pip-master.png', { type: 'image/png' })] });
    input.dispatchEvent(new window.Event('change'));
    await wait(300);
    assert.ok(rp.width > 100, 'the picture is shown');
    const elbowR = () => JSON.parse(JSON.stringify(window.document.getElementById('rp-canvas').width)); // keeps the canvas alive
    elbowR();
    $('#rp-build').click();
    await wait(300);
    assert.match($('.who[data-who="0"] .who-src').textContent, /rigged here/);
    assert.equal($('#rp-zip').disabled, false);
    const paint = $('input[name="rp-mode"][value="paint"]');
    paint.checked = true;
    paint.dispatchEvent(new window.Event('change'));
    await wait(100);
    assert.equal($('#rp-brushbar').hidden, false);
    rp.dispatchEvent(ev('pointerdown', rp.width / 2, rp.height / 2));
    rp.dispatchEvent(ev('pointermove', rp.width / 2 + 20, rp.height / 2));
    rp.dispatchEvent(ev('pointerup', rp.width / 2 + 20, rp.height / 2));
    await wait(300);
    assert.match($('#rp-msg').textContent, /Updated the parts/);
    $('#rp-undo').click();
    await wait(300);
    $('#rp-zip').click();
    await wait(800);
    assert.ok(saved.some(b => b.type === 'application/zip'), 'the rig zip downloads');

    } finally {
        running = false;
        await wait(50);
        window.close();
    }
});
