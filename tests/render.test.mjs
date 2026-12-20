/**
 * Draws the demo puppet with the real player code and compares it with the rig builder's preview.png. Skipped when
 * @napi-rs/canvas is not installed (npm i -D @napi-rs/canvas, or set NODE_CANVAS to a node_modules that has it).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { poseScene, drawScene, faceOverlay } from '../src/scene.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
let canvasLib = null;
for (const base of [process.env.NODE_CANVAS, join(root, 'node_modules'), '/opt/node-tools/node_modules'].filter(Boolean)) {
    try { canvasLib = createRequire(join(base, 'x.js'))('@napi-rs/canvas'); break; } catch { /* next */ }
}

test('the puppet at rest looks like the builder preview', { skip: !canvasLib && 'no @napi-rs/canvas' }, async () => {
    const { createCanvas, loadImage } = canvasLib;
    const { loadPuppet } = await import('../tools/render_frames.mjs');
    const p = await loadPuppet(join(root, 'demo', 'rig'));
    const [w, h] = p.rig.size;
    const c = createCanvas(w, h);
    const g = c.getContext('2d');
    const entries = [{ puppet: p, box: { x: 0, y: 0, width: w, height: h }, mirror: false }];
    drawScene(g, entries, poseScene(entries, 0, { idle: 0 }));
    const got = g.getImageData(0, 0, w, h).data;
    const pc = createCanvas(w, h);
    const pg = pc.getContext('2d');
    pg.drawImage(await loadImage(join(root, 'demo', 'rig', 'preview.png')), 0, 0);
    const want = pg.getImageData(0, 0, w, h).data;
    let differ = 0, opaque = 0;
    for (let i = 0; i < got.length; i += 4) {
        if (want[i + 3] > 128) opaque++;
        if (Math.abs(got[i + 3] - want[i + 3]) > 64 || (want[i + 3] > 200 && Math.abs(got[i] - want[i]) + Math.abs(got[i + 1] - want[i + 1]) + Math.abs(got[i + 2] - want[i + 2]) > 60)) differ++;
    }
    assert.ok(opaque > 10000, 'the preview has a character in it');
    assert.ok(differ / opaque < 0.02, `${(100 * differ / opaque).toFixed(2)}% of pixels differ`);
});

test('the joy face changes only the face box', { skip: !canvasLib && 'no @napi-rs/canvas' }, async () => {
    const { createCanvas, loadImage } = canvasLib;
    const { loadPuppet } = await import('../tools/render_frames.mjs');
    const p = await loadPuppet(join(root, 'demo', 'rig'));
    const [w, h] = p.rig.size;
    const draw = () => {
        const c = createCanvas(w, h);
        const g = c.getContext('2d');
        const entries = [{ puppet: p, box: { x: 0, y: 0, width: w, height: h }, mirror: false }];
        drawScene(g, entries, poseScene(entries, 0, { idle: 0 }));
        return g.getImageData(0, 0, w, h).data;
    };
    const before = draw();
    p.face = faceOverlay((a, b) => createCanvas(a, b), p.rig, await loadImage(join(root, 'demo', 'expressions', 'joy.png')), p.mask);
    assert.ok(p.face, 'the joy sprite is the master size, so its face is used');
    const after = draw();
    const [bx, by, bw, bh] = p.rig.face.box;
    let inside = 0, outside = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        if (Math.abs(before[i] - after[i]) + Math.abs(before[i + 1] - after[i + 1]) + Math.abs(before[i + 2] - after[i + 2]) > 30) {
            if (x >= bx && x < bx + bw && y >= by && y < by + bh) inside++; else outside++;
        }
    }
    assert.ok(inside > 200, `the face changed (${inside} pixels)`);
    assert.equal(outside, 0);
});
