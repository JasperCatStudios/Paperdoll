import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { newClip, setChannel, addKey, deleteKey, setLayer, setOrder, setTarget, setKind, setSeconds, cleanClip, compile, keyIndexAt } from '../src/clip-edit.js';
import { sampleClip } from '../src/rig-core.js';
import { makeZip, crc32 } from '../src/zip.js';
import { removeBackground, buildRig, standardJoints, jointsFromPose, moveJoint, guessFacing, paintLabels, LABELS, splitHair, handShape } from '../src/cutout.js';
import { readRig, readClip, poseBones, apply } from '../src/rig-core.js';
import { TEST_POSES } from '../src/rig-test.js';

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
    c = setLayer(c, 'lead', 1, 'arm_L_lower', 'behind_partner');
    c = setLayer(c, 'follow', 1.2, 'arm_L_lower', 'over_partner');
    c = setOrder(c, 'follow', 1.5, 'front');
    c = setTarget(c, 'lead', 'hand_L', 'partner.shoulder_R');
    const { clip, problems } = compile(c);
    assert.deepEqual(problems, []);
    assert.deepEqual(sampleClip(clip, 'lead', 1.1).layers, { arm_L_lower: 'behind_partner' });
    assert.equal(sampleClip(clip, 'follow', 1.6).order, 'front');
    assert.deepEqual(clip.targets.lead.hand_L, { who: 'partner', point: 'shoulder_R' });
    c = setLayer(c, 'lead', 1, 'arm_L_lower', '');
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
    const lower = files.find(f => f.name === 'arm_L_lower.png').image;
    assert.ok(lower.data.some((v, i) => i % 4 === 3 && v > 0), 'the left forearm has pixels');
    assert.ok(rig.parts.some(p => p.name === 'hand_R' && p.bone === 'hand_R') && rig.parts.some(p => p.name === 'hand_L'), 'hands are parts of their own');
    assert.ok(rig.joints.hand_tip_R, 'the hand end is measured');

    // A copy of the picture with a bigger right hand becomes a hand shape for the right hand.
    const other = { width: w, height: h, data: new Uint8ClampedArray(cut.data) };
    const wr = j.wrist_R, el = j.elbow_R;
    const c = [wr[0] + (wr[0] - el[0]) * 0.3, wr[1] + (wr[1] - el[1]) * 0.3];
    for (let y = -7; y <= 7; y++) for (let x = -7; x <= 7; x++) if (x * x + y * y <= 49) other.data.set([200, 120, 100, 255], ((Math.round(c[1]) + y) * w + Math.round(c[0]) + x) * 4);
    const built = buildRig(cut, j, 'Stick');
    const shape = handShape(cut, other, built.rig, built.cut.labels);
    assert.equal(shape.hand, 'hand_R');
    assert.ok(shape.image.width >= 14 && shape.offset[0] <= c[0] - 6);
    assert.ok(handShape(cut, cut, built.rig, built.cut.labels).problem, 'an unchanged copy is refused');

    // A brush stroke moves pixels between parts, and the changes can be put back.
    const cut2 = buildRig(cut, j, 'Stick').cut;
    const labels = cut2.labels;
    const before = labels.slice();
    const changes = paintLabels(labels, (q) => cut.data[q * 4 + 3] > 8, w, h, j.wrist_L[0], j.wrist_L[1], 6, LABELS.indexOf('torso'));
    assert.ok(changes.length > 0);
    assert.ok(labels.some((v, i) => v !== before[i]));
    for (let k = 0; k < changes.length; k += 2) labels[changes[k]] = changes[k + 1];
    assert.deepEqual([...labels], [...before], 'undoing a stroke restores the cut');

    // Hair layers ride on the head bone, in front of and behind it.
    const hair = { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
    for (let y = 10; y < 40; y++) for (let x = 80; x < 130; x++) hair.data.set([90, 40, 20, 255], (y * w + x) * 4);
    const withHair = buildRig(cut, j, 'Stick', { hairFront: hair, hairBack: hair });
    const names = withHair.rig.parts.map(p => p.name);
    assert.ok(names.includes('hair_front') && names.includes('hair_back'));
    assert.ok(names.indexOf('hair_back') < names.indexOf('torso') && names.indexOf('hair_front') > names.indexOf('head'));
    assert.equal(withHair.rig.parts.find(p => p.name === 'hair_front').bone, 'head');
});

test('symmetric rigging mirrors the other side, and the facing is guessed', () => {
    const j = standardJoints(832, 1216, 'front');
    assert.equal(guessFacing(j), 'front');
    assert.equal(guessFacing(standardJoints(832, 1216, 'right')), 'right');
    const moved = moveJoint(j, 'elbow_R', [200, 300], true);
    assert.deepEqual(moved.elbow_R, [200, 300]);
    assert.ok(Math.abs(moved.elbow_L[0] - (2 * j.neck[0] - 200)) < 1e-9 && moved.elbow_L[1] === 300, 'the left elbow mirrors');
    const alone = moveJoint(j, 'elbow_R', [200, 300], false);
    assert.deepEqual(alone.elbow_L, j.elbow_L, 'without symmetry the other side stays');
    assert.deepEqual(moveJoint(j, 'nose', [430, 170], true).neck, j.neck);
});

test('a T-pose rig is fitted so clips start from the standard pose, and old part names still read', () => {
    const j = standardJoints(832, 1216, 'front');
    const t = { ...j, elbow_R: [j.shoulder_R[0] - 160, j.shoulder_R[1]], wrist_R: [j.shoulder_R[0] - 320, j.shoulder_R[1]],
        elbow_L: [j.shoulder_L[0] + 160, j.shoulder_L[1]], wrist_L: [j.shoulder_L[0] + 320, j.shoulder_L[1]] };
    const demo = JSON.parse(readFileSync(new URL('../demo/rig/rig.json', import.meta.url), 'utf8'));
    const old = { arm_L_lower: 'arm_far_lower', arm_L_upper: 'arm_far_upper', arm_R_upper: 'arm_near_upper', arm_R_lower: 'arm_near_lower', leg_L: 'leg_far', leg_R: 'leg_near' };
    const raw = { ...demo, facing: 'front', size: [832, 1216], joints: t, parts: demo.parts.map(p => ({ ...p, name: old[p.name] || p.name })) };
    const { rig, problems } = readRig(raw);
    assert.ok(rig, problems.join(' '));
    assert.ok(rig.parts.some(p => p.name === 'arm_L_lower'), 'arm_far_lower reads as arm_L_lower');
    const mats = poseBones(rig, {});
    const wrist = apply(mats.forearm_R, t.wrist_R);
    const want = j.wrist_R;
    assert.ok(Math.hypot(wrist[0] - want[0], wrist[1] - want[1]) < 25, `the right wrist comes down to the standard pose (${wrist})`);
    // The hand comes down with the forearm: it keeps pointing the way the forearm points.
    const elbow = apply(mats.upper_arm_R, t.elbow_R), tip = apply(mats.hand_R, rig.joints.hand_tip_R);
    const fore = Math.atan2(wrist[1] - elbow[1], wrist[0] - elbow[0]), hand = Math.atan2(tip[1] - wrist[1], tip[0] - wrist[0]);
    assert.ok(Math.abs(fore - hand) < 0.05, 'the hand follows the fitted forearm');
    const raw2 = { ...raw, fit: false };
    const plain = apply(poseBones(readRig(raw2).rig, {}).forearm_R, t.wrist_R);
    assert.ok(Math.hypot(plain[0] - t.wrist_R[0], plain[1] - t.wrist_R[1]) < 1e-6, 'fit: false keeps the picture as drawn');
    const { clip } = readClip({ clip: 'x', seconds: 1, solo: [{ t: 0, layers: { arm_near_upper: 'normal' } }] });
    assert.ok(clip);
    for (const pose of TEST_POSES) assert.ok(pose.title && typeof pose.ch === 'object');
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

test('hair is split off a second copy of a bald master: over the figure is front hair, beside it back hair', () => {
    const w = 100, h = 100;
    const pic = () => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) });
    const bald = pic(), haired = pic();
    const fill = (img, x0, y0, x1, y1, rgb) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) img.data.set([...rgb, 255], (y * w + x) * 4); };
    fill(bald, 30, 10, 70, 90, [200, 170, 150]);
    fill(haired, 30, 10, 70, 90, [200, 170, 150]);
    fill(haired, 30, 10, 70, 25, [120, 40, 160]); // bangs over the head
    fill(haired, 70, 10, 85, 60, [120, 40, 160]); // a long lock beside the body
    haired.data.set([201, 171, 151, 255], (50 * w + 50) * 4); // one pixel a shade off: not hair
    const split = splitHair(bald, haired);
    const a = (img, x, y) => img.data[(y * w + x) * 4 + 3];
    assert.equal(a(split.front, 50, 15), 255);
    assert.equal(a(split.back, 50, 15), 0);
    assert.equal(a(split.back, 78, 30), 255);
    assert.equal(a(split.front, 50, 50), 0);
    assert.equal(splitHair(bald, { width: 10, height: 10, data: new Uint8ClampedArray(400) }), null);
});
