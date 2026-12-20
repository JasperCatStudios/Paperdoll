#!/usr/bin/env node
/**
 * Draws frames of a clip with the real player code into one PNG, for checking a clip by eye without SillyTavern.
 * Needs the @napi-rs/canvas package (npm i -D @napi-rs/canvas, or NODE_CANVAS=/path/to/node_modules).
 *
 *   node tools/render_frames.mjs --rig demo/rig --clip side_hug --pair --out /tmp/hug.png
 *   node tools/render_frames.mjs --rig demo/rig --clip wave --face demo/expressions/joy.png
 */

import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRig, readClip, findClip } from '../src/rig-core.js';
import { Puppet, poseScene, drawScene, faceOverlay } from '../src/scene.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, all) => {
    if (a.startsWith('--')) acc.push([a.slice(2), all[i + 1] && !all[i + 1].startsWith('--') ? all[i + 1] : true]);
    return acc;
}, []));

const require = createRequire(join(process.env.NODE_CANVAS || '/opt/node-tools/node_modules', 'x.js'));
const { createCanvas, loadImage } = require('@napi-rs/canvas');

export async function loadPuppet(rigDir, seed = 0) {
    const { rig, problems } = readRig(JSON.parse(readFileSync(join(rigDir, 'rig.json'), 'utf8')));
    if (!rig) throw new Error(problems.join(' '));
    const images = {};
    for (const p of rig.parts) if (!p.overlay) images[p.name] = await loadImage(join(rigDir, p.file));
    const puppet = new Puppet(rig, images, { seed });
    puppet.mask = rig.face?.mask ? await loadImage(join(rigDir, rig.face.mask)) : null;
    return puppet;
}

export function loadClips() {
    const index = JSON.parse(readFileSync(join(root, 'clips', 'index.json'), 'utf8'));
    return index.clips.map(f => readClip(JSON.parse(readFileSync(join(root, 'clips', f), 'utf8'))).clip).filter(Boolean);
}

async function main() {
    const rigDir = resolve(args.rig || join(root, 'demo', 'rig'));
    const clips = loadClips();
    const pair = Boolean(args.pair);
    const clip = args.clip ? findClip(clips, args.clip, { paired: pair }) : null;
    if (args.clip && !clip) throw new Error(`No ${pair ? 'pair' : 'solo'} clip called ${args.clip}`);
    const a = await loadPuppet(rigDir, 0);
    const b = pair ? await loadPuppet(rigDir, 3) : null;
    if (args.face) {
        const expr = await loadImage(resolve(args.face));
        a.face = faceOverlay((w, h) => createCanvas(w, h), a.rig, expr, a.mask);
    }
    const frames = Number(args.frames) || 6;
    const seconds = clip ? clip.seconds * (clip.loop ? 1 : 1) : 4;
    const boxH = 600, boxW = boxH * a.rig.size[0] / a.rig.size[1];
    const cellW = pair ? boxW * 2.1 : boxW * 1.4;
    const canvas = createCanvas(Math.round(cellW * frames), boxH + 30);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f4f1ea';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (clip) { a.play(clip, pair ? 'lead' : 'solo', 0); if (b) b.play(clip, 'follow', 0); }
    for (let f = 0; f < frames; f++) {
        const t = (seconds * f) / (frames - 1 || 1) - 1e-3 * (f === frames - 1);
        const x0 = f * cellW;
        const gap = Number(args.gap ?? 0.62);
        const entries = [{ puppet: a, box: { x: x0 + (pair ? cellW / 2 - boxW * (0.5 + gap / 2) : (cellW - boxW) / 2), y: 10, width: boxW, height: boxH }, mirror: false, partner: pair ? 1 : undefined }];
        if (b) entries.push({ puppet: b, box: { x: x0 + cellW / 2 - boxW * (0.5 - gap / 2), y: 10, width: boxW, height: boxH }, mirror: true, partner: 0 });
        const posed = poseScene(entries, Math.max(0, t), { idle: 0 });
        drawScene(ctx, entries, posed, pair ? [1, 0] : [0]);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#333';
        ctx.font = '16px sans-serif';
        ctx.fillText(`${clip ? clip.name : 'rest'} t=${Math.max(0, t).toFixed(2)}s`, x0 + 8, boxH + 26);
    }
    const out = resolve(args.out || '/tmp/paperdoll-frames.png');
    writeFileSync(out, canvas.toBuffer('image/png'));
    console.log(out);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main().catch(err => { console.error(err.message || err); process.exit(1); });
}
