/**
 * The one rig every Paperdoll character shares: the joints, the bones between them, the part names and the order they
 * are drawn in. Only the part pictures and the measured joint positions differ from character to character, so a
 * clip written once against these names plays on anyone.
 *
 * Sides follow OpenPose: _R is the character's own right. In the standard pose (turned slightly to the viewer's right)
 * the character's right side is the near side and the left side is the far side.
 *
 * rig/skeleton.json holds the same definition as data; tests/spec.test.mjs checks that the two agree.
 */

export const RIG_VERSION = 1;

/** The joints a rig.json must give, in image pixels. They are the OpenPose body keypoints the prep step reads. */
export const JOINTS = [
    'nose', 'neck',
    'shoulder_R', 'elbow_R', 'wrist_R',
    'shoulder_L', 'elbow_L', 'wrist_L',
    'hip_R', 'knee_R', 'ankle_R',
    'hip_L', 'knee_L', 'ankle_L',
];

/** OpenPose 18-keypoint body order, as DWPose writes it, mapped to our joint names (eyes and ears are not used). */
export const OPENPOSE_18 = [
    'nose', 'neck', 'shoulder_R', 'elbow_R', 'wrist_R', 'shoulder_L', 'elbow_L', 'wrist_L',
    'hip_R', 'knee_R', 'ankle_R', 'hip_L', 'knee_L', 'ankle_L', 'eye_R', 'eye_L', 'ear_R', 'ear_L',
];

/**
 * Bones: each turns around its `pivot` joint and points at its `tip`. `hips` is not a keypoint: it is the middle of
 * hip_R and hip_L. `hand_tip_R` and `hand_tip_L` (the end of the hand) are optional in rig.json: without them the hand
 * is taken to go on past the wrist in the forearm's direction. Children turn with their parent.
 */
export const BONES = [
    { name: 'root', parent: null, pivot: 'hips', tip: 'neck' },
    { name: 'torso', parent: 'root', pivot: 'hips', tip: 'neck' },
    { name: 'head', parent: 'torso', pivot: 'neck', tip: 'nose' },
    { name: 'upper_arm_R', parent: 'torso', pivot: 'shoulder_R', tip: 'elbow_R' },
    { name: 'forearm_R', parent: 'upper_arm_R', pivot: 'elbow_R', tip: 'wrist_R' },
    { name: 'upper_arm_L', parent: 'torso', pivot: 'shoulder_L', tip: 'elbow_L' },
    { name: 'forearm_L', parent: 'upper_arm_L', pivot: 'elbow_L', tip: 'wrist_L' },
    { name: 'hand_R', parent: 'forearm_R', pivot: 'wrist_R', tip: 'hand_tip_R' },
    { name: 'hand_L', parent: 'forearm_L', pivot: 'wrist_L', tip: 'hand_tip_L' },
    { name: 'thigh_R', parent: 'root', pivot: 'hip_R', tip: 'knee_R' },
    { name: 'shin_R', parent: 'thigh_R', pivot: 'knee_R', tip: 'ankle_R' },
    { name: 'thigh_L', parent: 'root', pivot: 'hip_L', tip: 'knee_L' },
    { name: 'shin_L', parent: 'thigh_L', pivot: 'knee_L', tip: 'ankle_L' },
];

/** The arms, for reaching: a hand's target is solved by turning these two bones. */
/** Joints a rig.json may also give. */
export const EXTRA_JOINTS = ['hand_tip_R', 'hand_tip_L'];

export const ARMS = {
    hand_R: { upper: 'upper_arm_R', lower: 'forearm_R', shoulder: 'shoulder_R', elbow: 'elbow_R', wrist: 'wrist_R' },
    hand_L: { upper: 'upper_arm_L', lower: 'forearm_L', shoulder: 'shoulder_L', elbow: 'elbow_L', wrist: 'wrist_L' },
};

/**
 * The parts, back to front: the draw order. Each part is one picture that moves rigidly with one bone. Left and right
 * are the character's own (as in OpenPose): facing you, their left arm is on your right. `face` is special: it is
 * where the current expression's face is laid over the head. Version 1 draws each whole leg on its thigh, and the
 * forearm and hand as one piece.
 *
 * This is the order for a character turned slightly to the right (the standard pose), whose left side is the far
 * side. A rig facing the front draws both arms in front of the body (see partOrder).
 */
export const PARTS = [
    { name: 'wings', bone: 'torso', optional: true },
    { name: 'hair_back', bone: 'head', optional: true },
    { name: 'tail', bone: 'root', optional: true },
    { name: 'arm_L_upper', bone: 'upper_arm_L' },
    { name: 'arm_L_lower', bone: 'forearm_L' },
    { name: 'hand_L', bone: 'hand_L', optional: true },
    { name: 'leg_L', bone: 'thigh_L' },
    { name: 'leg_R', bone: 'thigh_R' },
    { name: 'torso', bone: 'torso' },
    { name: 'head', bone: 'head' },
    { name: 'face', bone: 'head', overlay: true },
    { name: 'hair_front', bone: 'head', optional: true },
    { name: 'arm_R_upper', bone: 'upper_arm_R' },
    { name: 'arm_R_lower', bone: 'forearm_R' },
    { name: 'hand_R', bone: 'hand_R', optional: true },
];

/** Part names from Paperdoll 0.1 (near = the character's right, far = their left), still read in rigs and clips. */
export const OLD_PART_NAMES = {
    arm_far_upper: 'arm_L_upper', arm_far_lower: 'arm_L_lower', arm_near_upper: 'arm_R_upper', arm_near_lower: 'arm_R_lower',
    leg_far: 'leg_L', leg_near: 'leg_R',
};

/** The draw order for a rig: a front-facing character has both arms in front of the body. */
export function partOrder(facing) {
    const names = PARTS.map(p => p.name);
    if (facing !== 'front') return names;
    const arms = ['arm_L_upper', 'arm_L_lower', 'hand_L'];
    const rest = names.filter(n => !arms.includes(n));
    rest.splice(rest.indexOf('arm_R_upper'), 0, ...arms);
    return rest;
}

/**
 * The standard poses, in pixels of an 832 x 1216 picture: the joints drawn in workflow/poses. Clips are written
 * against these: a rig drawn in another pose (a T-pose, say) has its arms and legs turned to match them first, so a
 * clip moves every character the same way.
 */
export const STANDARD_POSES = {
    right: {
        nose: [440, 178], neck: [410, 282], shoulder_R: [325, 298], elbow_R: [268, 462], wrist_R: [210, 615],
        shoulder_L: [476, 292], elbow_L: [520, 458], wrist_L: [560, 610], hip_R: [368, 612], knee_R: [352, 862],
        ankle_R: [335, 1110], hip_L: [452, 608], knee_L: [470, 856], ankle_L: [488, 1100],
    },
    front: {
        nose: [416, 178], neck: [416, 282], shoulder_R: [328, 298], elbow_R: [270, 462], wrist_R: [212, 615],
        shoulder_L: [504, 298], elbow_L: [562, 462], wrist_L: [620, 615], hip_R: [372, 612], knee_R: [360, 862],
        ankle_R: [342, 1110], hip_L: [460, 612], knee_L: [472, 862], ankle_L: [490, 1110],
    },
};

/** The bones turned to the standard pose (arms and legs; the body and head keep the character's own lean). */
export const FITTED_BONES = ['upper_arm_R', 'forearm_R', 'upper_arm_L', 'forearm_L', 'thigh_R', 'shin_R', 'thigh_L', 'shin_L'];

/** What each part and bone is called on screen. */
export const PART_LABELS = {
    wings: 'Wings', hair_back: 'Back hair', tail: 'Tail', arm_L_upper: 'Left upper arm', arm_L_lower: 'Left forearm and hand',
    leg_L: 'Left leg', leg_R: 'Right leg', torso: 'Body', head: 'Head', face: 'Face', hair_front: 'Front hair',
    arm_R_upper: 'Right upper arm', arm_R_lower: 'Right forearm and hand', hand_R: 'Right hand', hand_L: 'Left hand',
};
/** A rig with hands of their own: the forearm part is only the forearm. */
export const LOWER_ARM_ALONE = { arm_R_lower: 'Right forearm', arm_L_lower: 'Left forearm' };
export const BONE_LABELS = {
    root: 'Whole body', torso: 'Body (bends at the hips)', head: 'Head', upper_arm_R: 'Right upper arm', forearm_R: 'Right forearm',
    upper_arm_L: 'Left upper arm', forearm_L: 'Left forearm', hand_R: 'Right wrist', hand_L: 'Left wrist', thigh_R: 'Right leg', shin_R: 'Right shin', thigh_L: 'Left leg', shin_L: 'Left shin',
};

export const PART_NAMES = PARTS.map(p => p.name);
export const BONE_NAMES = BONES.map(b => b.name);

/**
 * Named points every rig has, for reach targets: "partner.shoulder_R" or "self.head_top". Each sits on a bone, so it
 * follows the body as it moves.
 */
export const ANCHORS = {
    head_top: { bone: 'head' },
    nose: { bone: 'head', joint: 'nose' },
    neck: { bone: 'torso', joint: 'neck' },
    shoulder_R: { bone: 'torso', joint: 'shoulder_R' },
    shoulder_L: { bone: 'torso', joint: 'shoulder_L' },
    waist: { bone: 'torso' },
    hips: { bone: 'root', joint: 'hips' },
    hand_R: { bone: 'forearm_R', joint: 'wrist_R' },
    hand_L: { bone: 'forearm_L', joint: 'wrist_L' },
    palm_R: { bone: 'hand_R' },
    palm_L: { bone: 'hand_L' },
    elbow_R: { bone: 'upper_arm_R', joint: 'elbow_R' },
    elbow_L: { bone: 'upper_arm_L', joint: 'elbow_L' },
};

/** Channels a clip key may set, besides bone names: the whole body's shift (fractions of height) and lean (degrees). */
export const ROOT_CHANNELS = ['root_x', 'root_y', 'root_rot'];
export const REACH_CHANNELS = Object.keys(ARMS).map(h => `reach_${h}`);
