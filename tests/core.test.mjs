import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as spec from '../src/rig-spec.js';
import {
    readRig, readClip, poseBones, reach, anchorAt, apply, sampleClip, findClip, pairDrawOrder, placeMatrix, invert,
    idleChannels, mixChannels, channelsFromJoints, readPoseFile,
} from '../src/rig-core.js';
import { splitSpeakers, soloTags, soloActions, pairLabel } from '../src/tags.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const json = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'));
const demo = () => readRig(json('demo/rig/rig.json'));
const clips = () => json('clips/index.json').clips.map(f => readClip(json(`clips/${f}`)));
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);

test('rig/skeleton.json matches src/rig-spec.js', () => {
    const sk = json('rig/skeleton.json');
    assert.equal(sk.version, spec.RIG_VERSION);
    assert.deepEqual(sk.joints, spec.JOINTS);
    assert.deepEqual(sk.bones, spec.BONES);
    assert.deepEqual(sk.parts, spec.PARTS);
    assert.deepEqual(sk.anchors, spec.ANCHORS);
});

test('the demo rig reads with no problems', () => {
    const { rig, problems } = demo();
    assert.ok(rig, problems.join(' '));
    assert.deepEqual(problems, []);
    assert.ok(rig.face?.box?.length === 4);
    assert.deepEqual(rig.parts.map(p => p.name), spec.PARTS.map(p => p.name).filter(n => rig.parts.some(p => p.name === n)));
});

test('a rig with a path in a file name or a missing joint is refused', () => {
    const raw = json('demo/rig/rig.json');
    const bad = structuredClone(raw);
    bad.parts[0].file = '../../secrets.png';
    assert.ok(readRig(bad).problems.some(p => /unusable file name/.test(p)));
    const noJoint = structuredClone(raw);
    delete noJoint.joints.elbow_R;
    assert.equal(readRig(noJoint).rig, null);
    assert.equal(readRig({ ...raw, paperdoll: 2 }).rig, null);
});

test('posing with no channels leaves every point where it is', () => {
    const { rig } = demo();
    const mats = poseBones(rig, {});
    for (const [name, m] of Object.entries(mats)) assert.deepEqual(m.map(v => Math.round(v * 1e6) / 1e6), [1, 0, 0, 1, 0, 0], name);
});

test('turning the upper arm carries the forearm with it', () => {
    const { rig } = demo();
    const mats = poseBones(rig, { upper_arm_L: 90 });
    const elbow = apply(mats.upper_arm_L, rig.joints.elbow_L);
    const s = rig.joints.shoulder_L;
    near(Math.hypot(elbow[0] - s[0], elbow[1] - s[1]), rig.bones.upper_arm_L.length, 1e-6, 'arm keeps its length');
    const wristViaForearm = apply(mats.forearm_L, rig.joints.wrist_L);
    const wristViaUpper = apply(mats.upper_arm_L, rig.joints.wrist_L);
    near(wristViaForearm[0], wristViaUpper[0], 1e-6, 'x'); near(wristViaForearm[1], wristViaUpper[1], 1e-6, 'y');
});

test('a hand reaches a point within reach', () => {
    const { rig } = demo();
    const s = rig.joints.shoulder_L;
    const target = [s[0] + 150, s[1] + 40];
    const ch = reach(rig, {}, 'hand_L', target, 1);
    const hand = anchorAt(rig, poseBones(rig, ch), 'hand_L');
    near(hand[0], target[0], 0.5, 'x'); near(hand[1], target[1], 0.5, 'y');
});

test('a hand reaching too far points straight at the target', () => {
    const { rig } = demo();
    const s = rig.joints.shoulder_R;
    const target = [s[0] - 2000, s[1]];
    const ch = reach(rig, {}, 'hand_R', target, 1);
    const hand = anchorAt(rig, poseBones(rig, ch), 'hand_R');
    assert.ok(hand[0] < s[0] - rig.bones.upper_arm_R.length, 'arm stretched toward the target');
    near(hand[1], s[1], 2, 'level with the shoulder');
});

test('half a reach lands between the pose and the target', () => {
    const { rig } = demo();
    const s = rig.joints.shoulder_L;
    const target = [s[0] + 150, s[1] - 60];
    const full = anchorAt(rig, poseBones(rig, reach(rig, {}, 'hand_L', target, 1)), 'hand_L');
    const half = anchorAt(rig, poseBones(rig, reach(rig, {}, 'hand_L', target, 0.5)), 'hand_L');
    const rest = rig.joints.wrist_L;
    assert.ok(Math.hypot(half[0] - full[0], half[1] - full[1]) > 5);
    assert.ok(Math.hypot(half[0] - rest[0], half[1] - rest[1]) > 5);
});

test('every shipped clip reads with no problems and answers to its aliases', () => {
    for (const { clip, problems } of clips()) {
        assert.ok(clip, problems.join(' '));
        assert.deepEqual(problems, [], clip.name);
    }
    const list = clips().map(c => c.clip);
    assert.equal(findClip(list, 'hug', { paired: true })?.name, 'side_hug');
    assert.equal(findClip(list, 'Hold Hands', { paired: true })?.name, 'hold_hands');
    assert.equal(findClip(list, 'dance', { paired: false })?.name, 'dance');
    assert.equal(findClip(list, 'dance', { paired: true })?.name, 'dance');
    assert.equal(findClip(list, 'wave', { paired: true }), null);
    assert.equal(findClip(list, 'kiss', { paired: true }), null, 'kisses stay as pictures');
});

test('a clip eases between keys, loops and holds', () => {
    const { clip } = readClip({ clip: 't', seconds: 2, loop: false, solo: [{ t: 0, head: 0 }, { t: 1, head: 10 }] });
    assert.equal(sampleClip(clip, 'solo', 0).channels.head, 0);
    near(sampleClip(clip, 'solo', 0.5).channels.head, 5, 1e-9, 'midway');
    assert.equal(sampleClip(clip, 'solo', 1.7).channels.head, 10);
    assert.equal(sampleClip(clip, 'solo', 2.5).done, true);
    const loop = readClip({ clip: 'l', seconds: 2, repeat: 2, solo: [{ t: 0, head: 0 }, { t: 1, head: 10 }] }).clip;
    near(sampleClip(loop, 'solo', 1.5).channels.head, 5, 1e-9, 'wraps back toward the first key');
    assert.equal(sampleClip(loop, 'solo', 3).done, false);
    assert.equal(sampleClip(loop, 'solo', 4.01).done, true);
});

test('clip files with unknown channels, targets or parts are reported', () => {
    const { problems } = readClip({ clip: 'x', seconds: 1, solo: [{ t: 0, elbow_wobble: 3 }], targets: { solo: { hand_R: 'partner.head_top' } } });
    assert.ok(problems.some(p => /Unknown channel/.test(p)));
    assert.ok(problems.some(p => /cannot reach a partner/.test(p)));
});

test('pair draw order puts the arm that goes behind the partner first', () => {
    const order = pairDrawOrder([
        { key: 'f', parts: ['torso', 'head'] },
        { key: 'l', parts: ['arm_L_upper', 'torso', 'head'], layers: { arm_L_upper: 'behind_partner' } },
    ]);
    assert.deepEqual(order.map(x => `${x.key}.${x.part}`), ['l.arm_L_upper', 'f.torso', 'f.head', 'l.torso', 'l.head']);
});

test('placing and mirroring keep the feet on the box bottom', () => {
    const { rig } = demo();
    const box = { x: 100, y: 50, width: 208, height: 304 };
    for (const mirror of [false, true]) {
        const m = placeMatrix(rig, box, mirror);
        const foot = apply(m, [rig.size[0] / 2, rig.size[1]]);
        near(foot[0], 204, 1e-9, 'centre'); near(foot[1], 354, 1e-9, 'bottom');
        const back = apply(invert(m), foot);
        near(back[0], rig.size[0] / 2, 1e-6, 'inverse x');
    }
});

test('idle motion is small and mixes smoothly', () => {
    const ch = idleChannels(3.3, 1, 0);
    for (const v of Object.values(ch)) assert.ok(Math.abs(v) < 3);
    assert.deepEqual(idleChannels(1, 0), {});
    assert.equal(mixChannels({ head: 0 }, { head: 10 }, 0.25).head, 2.5);
});

test('speakers and solo tags are read per speaker', () => {
    const text = 'She smiles. [wave] ⟦Rowan⟧ He laughs [dance] and spins. [[Mira]] [hug:Rowan] [excited]';
    const parts = splitSpeakers(text, 'Elowen');
    assert.deepEqual(parts.map(p => p.name), ['Elowen', 'Rowan', 'Mira']);
    assert.deepEqual(soloTags('[wave] [Happy Dance] [hug:Rowan]'), ['wave', 'happy_dance']);
    const list = clips().map(c => c.clip);
    const acts = soloActions(text, 'Elowen', undefined, t => findClip(list, t, { paired: false }));
    assert.equal(acts.get('elowen')?.name, 'wave');
    assert.equal(acts.get('rowan')?.name, 'dance');
    assert.equal(acts.has('mira'), false, 'pair tags and expression tags are not solo clips');
    assert.deepEqual(pairLabel('hug_lead_right'), { action: 'hug', role: 'lead', side: 'right' });
    assert.equal(pairLabel('joy'), null);
});

test('a pair clip can move an arm behind or over the partner from one key to the next', () => {
    const { clip, problems } = readClip({
        clip: 'x', seconds: 2, loop: false,
        lead: [{ t: 0, head: 0 }, { t: 0.5, layers: { arm_L_lower: 'behind_partner' } }, { t: 1.5, layers: { arm_L_lower: 'normal' }, order: 'back' }],
        follow: [{ t: 0, head: 0 }, { t: 1, layers: { arm_R_lower: 'over_partner' } }],
        layers: { lead: { arm_L_upper: 'behind_partner' } },
    });
    assert.deepEqual(problems, []);
    assert.deepEqual(sampleClip(clip, 'lead', 0.2).layers, { arm_L_upper: 'behind_partner' });
    assert.deepEqual(sampleClip(clip, 'lead', 0.7).layers, { arm_L_upper: 'behind_partner', arm_L_lower: 'behind_partner' });
    assert.deepEqual(sampleClip(clip, 'lead', 1.6).layers, { arm_L_upper: 'behind_partner' });
    assert.equal(sampleClip(clip, 'lead', 1.6).order, 'back');
    assert.deepEqual(sampleClip(clip, 'follow', 1.2).layers, { arm_R_lower: 'over_partner' });
    const bad = readClip({ clip: 'y', seconds: 1, lead: [{ t: 0, layers: { tentacle: 'behind_partner', head: 'sideways' } }], follow: [{ t: 0 }] });
    assert.ok(bad.problems.some(p => /Unknown part "tentacle"/.test(p)));
    assert.ok(bad.problems.some(p => /must be one of/.test(p)));
});

test('the back person\'s arm can be drawn over the person in front', () => {
    const order = pairDrawOrder([
        { key: 'f', parts: ['arm_L_lower', 'torso'], layers: { arm_L_lower: 'over_partner' } },
        { key: 'l', parts: ['torso', 'head'] },
    ]);
    assert.deepEqual(order.map(x => `${x.key}.${x.part}`), ['f.torso', 'l.torso', 'l.head', 'f.arm_L_lower']);
});

test('hands turn at the wrist, take shapes from a clip, and a pose file poses a rig', () => {
    const raw = json('demo/rig/rig.json');
    const { rig } = readRig({ ...raw, hands: { fist: { hand_R: { file: 'hand_R.png', offset: [1, 2] } }, 'Bad Name!': {} } });
    assert.ok(rig.parts.some(p => p.name === 'hand_R' && p.bone === 'hand_R'), 'the demo has a right hand');
    assert.deepEqual(rig.hands.fist.hand_R.offset, [1, 2]);
    assert.ok(rig.joints.hand_tip_R, 'the hand has an end');
    // Turning the wrist moves the hand's end and not the wrist.
    const mats = poseBones(rig, { hand_R: 40 });
    const wrist = apply(mats.hand_R, rig.joints.wrist_R), tip = apply(mats.hand_R, rig.joints.hand_tip_R);
    near(wrist[0], rig.joints.wrist_R[0], 1e-6, 'wrist x');
    assert.ok(Math.hypot(tip[0] - rig.joints.hand_tip_R[0], tip[1] - rig.joints.hand_tip_R[1]) > 5, 'the hand turned');
    // A clip key switches a hand shape from its time on.
    const { clip, problems } = readClip({ clip: 'grab', seconds: 2, loop: false, solo: [{ t: 0, hands: { hand_R: 'fist' } }, { t: 1, hands: { hand_R: 'normal' } }] });
    assert.deepEqual(problems, []);
    assert.equal(sampleClip(clip, 'solo', 0.5).hands.hand_R, 'fist');
    assert.equal(sampleClip(clip, 'solo', 1.5).hands.hand_R, undefined);
    // Joints posed by some channels give those channels back.
    const want = { upper_arm_R: 35, forearm_R: -20, upper_arm_L: -50, forearm_L: 30, head: 8, thigh_R: 12, shin_L: -15, root_rot: 6 };
    const posed = poseBones(rig, want);
    const joints = {};
    for (const b of ['torso', 'head', 'upper_arm_R', 'forearm_R', 'upper_arm_L', 'forearm_L', 'thigh_R', 'shin_R', 'thigh_L', 'shin_L']) {
        const names = spec.BONES.find(x => x.name === b);
        joints[names.pivot] = apply(posed[b], rig.joints[names.pivot]);
        joints[names.tip] = apply(posed[b], rig.joints[names.tip]);
    }
    delete joints.hips;
    const got = channelsFromJoints(rig, joints);
    for (const [c, v] of Object.entries(want)) near(got[c], v, 0.6, c);
    // openpose-editor files and DWPose files both read.
    assert.deepEqual(readPoseFile({ width: 10, height: 10, keypoints: [[1, 2], [3, 4]] }), { nose: [1, 2], neck: [3, 4] });
    const dw = readPoseFile([{ canvas_width: 100, canvas_height: 200, people: [{ pose_keypoints_2d: [0.5, 0.25, 1, 0.5, 0.5, 1, 0, 0, 0] }] }]);
    assert.deepEqual(dw, { nose: [50, 50], neck: [50, 100] });
});
