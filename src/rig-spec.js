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
 * hip_R and hip_L. Children turn with their parent.
 */
export const BONES = [
    { name: 'root', parent: null, pivot: 'hips', tip: 'neck' },
    { name: 'torso', parent: 'root', pivot: 'hips', tip: 'neck' },
    { name: 'head', parent: 'torso', pivot: 'neck', tip: 'nose' },
    { name: 'upper_arm_R', parent: 'torso', pivot: 'shoulder_R', tip: 'elbow_R' },
    { name: 'forearm_R', parent: 'upper_arm_R', pivot: 'elbow_R', tip: 'wrist_R' },
    { name: 'upper_arm_L', parent: 'torso', pivot: 'shoulder_L', tip: 'elbow_L' },
    { name: 'forearm_L', parent: 'upper_arm_L', pivot: 'elbow_L', tip: 'wrist_L' },
    { name: 'thigh_R', parent: 'root', pivot: 'hip_R', tip: 'knee_R' },
    { name: 'shin_R', parent: 'thigh_R', pivot: 'knee_R', tip: 'ankle_R' },
    { name: 'thigh_L', parent: 'root', pivot: 'hip_L', tip: 'knee_L' },
    { name: 'shin_L', parent: 'thigh_L', pivot: 'knee_L', tip: 'ankle_L' },
];

/** The arms, for reaching: a hand's target is solved by turning these two bones. */
export const ARMS = {
    hand_R: { upper: 'upper_arm_R', lower: 'forearm_R', shoulder: 'shoulder_R', elbow: 'elbow_R', wrist: 'wrist_R' },
    hand_L: { upper: 'upper_arm_L', lower: 'forearm_L', shoulder: 'shoulder_L', elbow: 'elbow_L', wrist: 'wrist_L' },
};

/**
 * The parts, back to front: the draw order. Each part is one picture that moves rigidly with one bone. `face` is
 * special: it is where the current expression's face is laid over the head. Version 1 draws each whole leg on its
 * thigh, and the forearm and hand as one piece.
 */
export const PARTS = [
    { name: 'wings', bone: 'torso', optional: true },
    { name: 'hair_back', bone: 'head', optional: true },
    { name: 'tail', bone: 'root', optional: true },
    { name: 'arm_far_upper', bone: 'upper_arm_L' },
    { name: 'arm_far_lower', bone: 'forearm_L' },
    { name: 'leg_far', bone: 'thigh_L' },
    { name: 'leg_near', bone: 'thigh_R' },
    { name: 'torso', bone: 'torso' },
    { name: 'head', bone: 'head' },
    { name: 'face', bone: 'head', overlay: true },
    { name: 'hair_front', bone: 'head', optional: true },
    { name: 'arm_near_upper', bone: 'upper_arm_R' },
    { name: 'arm_near_lower', bone: 'forearm_R' },
];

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
    elbow_R: { bone: 'upper_arm_R', joint: 'elbow_R' },
    elbow_L: { bone: 'upper_arm_L', joint: 'elbow_L' },
};

/** Channels a clip key may set, besides bone names: the whole body's shift (fractions of height) and lean (degrees). */
export const ROOT_CHANNELS = ['root_x', 'root_y', 'root_rot'];
export const REACH_CHANNELS = Object.keys(ARMS).map(h => `reach_${h}`);
