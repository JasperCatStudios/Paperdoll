/**
 * The rig test: a set of poses that bend every joint, so you can see straight away whether a new rig cuts and turns
 * cleanly (an arm that takes a slice of the body with it, a gap at a shoulder, a hand left behind). The animator plays
 * them one after another and draws them all on one pose sheet.
 *
 * Turns are in the clip convention: degrees from the standard pose, positive clockwise on screen, for a character
 * facing you or turned to your right. The right arm is on your left; raising it outward is clockwise (+), raising the
 * left arm outward is counter-clockwise (−).
 */

export const TEST_POSES = [
    { title: 'Standard pose', ch: {} },
    { title: 'Arms out', ch: { upper_arm_R: 62, upper_arm_L: -62 } },
    { title: 'Arms up', ch: { upper_arm_R: 145, forearm_R: 10, upper_arm_L: -145, forearm_L: -10 } },
    { title: 'Hands on hips', ch: { upper_arm_R: 32, forearm_R: -105, upper_arm_L: -32, forearm_L: 105 } },
    { title: 'Arms crossed', ch: { upper_arm_R: -28, forearm_R: -95, upper_arm_L: 28, forearm_L: 95 } },
    { title: 'Wave', ch: { upper_arm_L: -115, forearm_L: -35, head: 6 } },
    { title: 'Elbows bent up', ch: { upper_arm_R: 70, forearm_R: 85, upper_arm_L: -70, forearm_L: -85 } },
    { title: 'Head tilt', ch: { head: -16 } },
    { title: 'Head tilt the other way', ch: { head: 16 } },
    { title: 'Lean', ch: { root_rot: -9, torso: -6, head: 6 } },
    { title: 'Lean the other way', ch: { root_rot: 9, torso: 6, head: -6 } },
    { title: 'Step out', ch: { thigh_R: 18, thigh_L: -6, root_rot: -2 } },
    { title: 'Kick', ch: { thigh_L: -32, upper_arm_R: 40, upper_arm_L: -25, root_rot: 4 } },
];
