import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newClip, setChannel, addKey, deleteKey, setLayer, setOrder, setTarget, setKind, setSeconds, cleanClip, compile, keyIndexAt } from '../src/clip-edit.js';
import { sampleClip } from '../src/rig-core.js';
import { makeZip, crc32 } from '../src/zip.js';
import { removeBackground, buildRig, standardJoints, jointsFromPose } from '../src/cutout.js';
import { readRig } from '../src/rig-core.js';

test('editing a clip: a change at a new time makes a key there', () => {
    let c = newClip('solo');
    c = setChannel(c, 'solo', 0.8, 'upper_arm_L', -90);
    assert.equal(c.solo.length, 2);
    assert.equal(keyIndexAt(c, 'solo', 0.81), 1, 'a key 0.01 s away is the same key');
    c = setChannel(c, 'solo', 0.81, 'forearm_L', -20);
    assert.equal(c.solo.length, 2);
    assert.deepEqual(c.solo[1], { t: 0.8, upper_arm_L: -90, forearm_L: -20 });
    const { clip, problems } = compile(c);
    assert.deepEqual(problems, []);
    assert.equal(sampleClip(clip, 'solo', 0.8).channels.upper_arm_L, -90);
    c = setChannel(c, 'solo', 0.8, 'upper_arm_L', null);
    assert.equal('upper_arm_L' in c.solo[1], false, 'clearing a channel removes it from the key');
    c = deleteKey(c, 'solo', 0.8);
    assert.equal(c.solo.length, 1);
    assert.equal(deleteKey(c, 'solo', 0).solo.length, 1, 'the last key stays');
});

test('editing a pair clip: layers, order, targets and the whole pose in one key', () => {
    let c = newClip('pair');
    c = addKey(c, 'lead', 1, { upper_arm_L: -40, reach_hand_L: 1 });
    c = setLayer(c, 'lead', 1, 'arm_far_lower', 'behind_partner');
    c = setLayer(c, 'follow', 1.2, 'arm_far_lower', 'over_partner');
    c = setOrder(c, 'follow', 1.5, 'front');
    c = setTarget(c, 'lead', 'hand_L', 'partner.shoulder_R');
    const { clip, problems } = compile(c);
    assert.deepEqual(problems, []);
    assert.deepEqual(sampleClip(clip, 'lead', 1.1).layers, { arm_far_lower: 'behind_partner' });
    assert.equal(sampleClip(clip, 'follow', 1.6).order, 'front');
    assert.deepEqual(clip.targets.lead.hand_L, { who: 'partner', point: 'shoulder_R' });
    c = setLayer(c, 'lead', 1, 'arm_far_lower', '');
    assert.equal(c.lead.find(k => k.t === 1).layers, undefined);
});

test('switching between one and two people, shortening, and cleaning for saving', () => {
    let c = setChannel(newClip('solo'), 'solo', 1.5, 'head', 8);
    const p = setKind(c, 'pair');
    assert.ok(p.lead && p.follow && !p.solo);
    assert.equal(p.lead[1].head, 8);
    c = setSeconds(c, 1);
    assert.equal(c.solo[1].t, 1);
    c.clip = 'My Twirl!'; c.aliases = 'spin, Spin Around, my_twirl';
    const out = cleanClip(c);
    assert.equal(out.clip, 'my_twirl');
    assert.deepEqual(out.aliases, ['spin', 'spin_around']);
});

test('the zip writer makes a zip that unzip tools read', { skip: spawnSync('python3', ['-c', '1']).status !== 0 && 'needs python3' }, () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
    const zip = makeZip([{ name: 'rig/rig.json', data: '{"a":1}' }, { name: 'rig/x.bin', data: new Uint8Array([0, 1, 2, 255]) }]);
    const dir = mkdtempSync(join(tmpdir(), 'pdzip-'));
    writeFileSync(join(dir, 'a.zip'), zip);
    const r = spawnSync('python3', ['-c', 'import zipfile,sys; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print(z.namelist(), z.read("rig/rig.json"), list(z.read("rig/x.bin")))', join(dir, 'a.zip')], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\['rig\/rig.json', 'rig\/x.bin'\] b'\{"a":1\}' \[0, 1, 2, 255\]/);
});

test('rigging a picture in the browser code: background keyed out, parts cut, rig readable', () => {
    // A small stick figure on grey, drawn into a plain RGBA buffer at the standard pose.
    const w = 208, h = 304;
    const data = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) data.set([214, 214, 214, 255], i * 4);
    const j = standardJoints(w, h);
    const ink = (x, y, rgb) => { if (x >= 0 && y >= 0 && x < w && y < h) data.set([...rgb, 255], (Math.round(y) * w + Math.round(x)) * 4); };
    const line = (a, b, r, rgb) => {
        for (let s = 0; s <= 1; s += 0.01) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
            if (dx * dx + dy * dy <= r * r) ink(a[0] + (b[0] - a[0]) * s + dx, a[1] + (b[1] - a[1]) * s + dy, rgb);
        }
    };
    line(j.neck, [(j.hip_R[0] + j.hip_L[0]) / 2, j.hip_R[1]], 14, [80, 150, 140]);
    for (const s of ['R', 'L']) {
        line(j[`shoulder_${s}`], j[`elbow_${s}`], 4, [80, 150, 140]); line(j[`elbow_${s}`], j[`wrist_${s}`], 4, [240, 210, 190]);
        line(j[`hip_${s}`], j[`knee_${s}`], 5, [60, 60, 80]); line(j[`knee_${s}`], j[`ankle_${s}`], 5, [60, 60, 80]);
    }
    line(j.neck, j.shoulder_R, 5, [80, 150, 140]); line(j.neck, j.shoulder_L, 5, [80, 150, 140]);
    line(j.nose, j.nose, 16, [240, 210, 190]);
    const cut = removeBackground({ width: w, height: h, data });
    assert.equal(cut.keyed, true);
    assert.equal(cut.data[3], 0, 'a corner is transparent');
    const { rig, files, problems } = buildRig(cut, j, 'Stick');
    assert.deepEqual(problems, []);
    const read = readRig(rig);
    assert.ok(read.rig, read.problems.join(' '));
    assert.deepEqual(read.problems, []);
    for (const p of rig.parts) assert.ok(files.find(f => f.name === p.file), p.file);
    assert.ok(rig.face && files.find(f => f.name === 'face_mask.png'));
    const lower = files.find(f => f.name === 'arm_far_lower.png').image;
    assert.ok(lower.data.some((v, i) => i % 4 === 3 && v > 0), 'the far forearm has pixels');
});

test('joints come from a DWPose keypoints file, normalized or in pixels', () => {
    const flat = (scale) => ['nose', 'neck', 'shoulder_R', 'elbow_R', 'wrist_R', 'shoulder_L', 'elbow_L', 'wrist_L', 'hip_R', 'knee_R', 'ankle_R', 'hip_L', 'knee_L', 'ankle_L', 'eye_R', 'eye_L', 'ear_R', 'ear_L']
        .flatMap((n, i) => [((i + 1) * 40) / scale, ((i + 1) * 60) / scale, i < 14 ? 1 : 0]);
    const a = jointsFromPose([{ people: [{ pose_keypoints_2d: flat(832) }], canvas_width: 832, canvas_height: 1216 }], 832, 1216);
    assert.deepEqual(a.neck.map(Math.round), [80, Math.round(120 * 1216 / 832)]);
    const b = jointsFromPose({ people: [{ pose_keypoints_2d: flat(1) }], canvas_width: 832, canvas_height: 1216 }, 416, 608);
    assert.deepEqual(b.neck, [40, 60]);
    assert.throws(() => jointsFromPose({ people: [] }, 1, 1), /no person/);
});
