/**
 * One or two puppets on one canvas, frame by frame: which clip each plays, the idle under it, hands reaching for the
 * partner, and the draw itself. No DOM here: the canvas, the pictures and the clock are handed in, so the same code
 * draws in SillyTavern and in tests/render.test.mjs (with @napi-rs/canvas).
 */

import {
    poseBones, reach, anchorAt, apply, invert, mul, placeMatrix, sampleClip, idleChannels, addChannels, mixChannels,
    pairDrawOrder,
} from './rig-core.js';

const FADE = 0.35;

/**
 * A puppet: one character's rig and pictures, and what it is playing.
 */
export class Puppet {
    /**
     * @param {object} rig from readRig
     * @param {Record<string, any>} images part name -> a drawable picture
     * @param {{ seed?: number }} [opts]
     */
    constructor(rig, images, opts = {}) {
        this.rig = rig;
        this.images = images;
        this.face = null; // a drawable the size of rig.face.box, or null to show the rig's own face
        this.seed = Number(opts.seed) || 0;
        this.clip = null;
        this.role = 'solo';
        this.started = 0;
        this.ending = null; // { at, channels } while fading out
        this.layers = null; // part -> behind_partner / over_partner, from the clip at this moment
        this.order = null; // 'front' or 'back' when the clip puts this person in front of or behind the partner
        this.hands = null; // hand part -> shape name (a fist...), from the clip at this moment
        this.onDone = null;
        this.fade = FADE; // seconds to blend a clip in and out (the animator sets 0 to see keys exactly)
        this.autoStop = true; // stop a solo clip when it ends (the animator holds it)
    }

    /** Starts a clip now (or stops with null). A clip already playing in the same role keeps going. */
    play(clip, role = 'solo', now = 0, onDone = null) {
        if (clip && this.clip === clip && this.role === role && !this.ending) return;
        if (!clip) { this.stop(now); return; }
        this.clip = clip;
        this.role = role;
        this.started = now;
        this.ending = null;
        this.onDone = onDone;
    }

    /** Fades the current clip out. */
    stop(now = 0) {
        if (!this.clip || this.ending) return;
        this.ending = { at: now, channels: sampleClip(this.clip, this.role, now - this.started).channels };
    }

    get playing() {
        return Boolean(this.clip) && !this.ending;
    }

    /** The channels at `now` (seconds): idle, with the clip faded in or out on top. */
    channels(now, { idle = 1 } = {}) {
        const base = idleChannels(now, idle, this.seed);
        if (!this.clip || this.ending) { this.layers = null; this.order = null; this.hands = null; }
        if (!this.clip) return base;
        const under = this.clip.idle === false ? {} : base;
        if (this.ending) {
            const u = this.fade > 0 ? Math.min(1, (now - this.ending.at) / this.fade) : 1;
            if (u >= 1) {
                const done = this.onDone;
                this.clip = null; this.ending = null; this.onDone = null;
                if (done) done();
                return base;
            }
            return mixChannels(addChannels(under, this.ending.channels), base, u);
        }
        const elapsed = now - this.started;
        const { channels, done, layers, order, hands } = sampleClip(this.clip, this.role, elapsed);
        this.layers = layers;
        this.order = order;
        this.hands = hands;
        if (done && this.role === 'solo' && this.autoStop) this.stop(now);
        const u = this.fade > 0 ? Math.min(1, elapsed / this.fade) : 1;
        return mixChannels(base, addChannels(under, channels), u);
    }
}

/**
 * Poses everyone on one canvas for this frame. Each entry says where the puppet stands (`box`, canvas pixels) and
 * whether it is mirrored; a pair also names its partner's index. Reaches are solved in each puppet's own pixels,
 * with the partner's points carried across through both placements.
 *
 * @param {{ puppet: Puppet, box: object, mirror: boolean, partner?: number }[]} entries
 * @param {number} now seconds
 * @param {{ idle?: number }} [opts]
 * @returns {{ mats: Record<string, number[]>, place: number[], channels: object }[]}
 */
export function poseScene(entries, now, opts = {}) {
    const posed = entries.map(e => {
        const channels = e.puppet.channels(now, opts);
        const place = placeMatrix(e.puppet.rig, e.box, e.mirror);
        return { channels, place, mats: poseBones(e.puppet.rig, channels) };
    });
    // Two rounds, so a hand that reaches for a partner who is also moving lands where the partner ends up.
    for (let round = 0; round < 2; round++) {
        entries.forEach((e, i) => {
            const p = e.puppet;
            const targets = p.clip && !p.ending ? p.clip.targets?.[p.role] : null;
            if (!targets) return;
            const weightAt = (hand) => {
                const v = posed[i].channels[`reach_${hand}`];
                return v === undefined ? 1 : v;
            };
            const ch = { ...posed[i].channels };
            for (const [hand, t] of Object.entries(targets)) {
                const w = weightAt(hand);
                if (!(w > 0)) continue;
                let point = null;
                if (t.who === 'self') point = anchorAt(p.rig, posed[i].mats, t.point);
                else if (Number.isInteger(e.partner) && posed[e.partner]) {
                    const other = entries[e.partner].puppet;
                    const there = anchorAt(other.rig, posed[e.partner].mats, t.point);
                    if (there) point = apply(invert(posed[i].place), apply(posed[e.partner].place, there));
                }
                if (point) reach(p.rig, ch, hand, point, w);
            }
            posed[i].channels = ch;
            posed[i].mats = poseBones(p.rig, ch);
        });
    }
    return posed;
}

/** Draws one part of one puppet. */
function drawPart(ctx, puppet, posed, partName) {
    const part = puppet.rig.parts.find(p => p.name === partName);
    if (!part) return;
    const m = mul(posed.place, posed.mats[part.bone]);
    ctx.setTransform(m[0], m[1], m[2], m[3], m[4], m[5]);
    if (part.overlay) {
        if (puppet.face && puppet.rig.face) {
            const [x, y, w, h] = puppet.rig.face.box;
            ctx.drawImage(puppet.face, x, y, w, h);
        }
        return;
    }
    // A hand shape the clip asks for, when the rig has that picture; otherwise the hand as drawn in the master.
    const shape = puppet.hands?.[part.name];
    const alt = shape && puppet.rig.hands?.[shape]?.[part.name];
    const altImg = alt && puppet.images[`${part.name}:${shape}`];
    if (altImg) { ctx.drawImage(altImg, alt.offset[0], alt.offset[1]); return; }
    const img = puppet.images[part.name];
    if (img) ctx.drawImage(img, part.offset[0], part.offset[1]);
}

/**
 * Draws a posed scene. With two people, `layers` from the pair clip let an arm pass behind the partner's back. The
 * first entry is drawn behind the second unless `order` says otherwise.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {{ puppet: Puppet }[]} entries
 * @param {ReturnType<typeof poseScene>} posed
 * @param {number[]} [order] entry indexes, back to front
 */
export function drawScene(ctx, entries, posed, order = entries.map((_, i) => i)) {
    ctx.save();
    // A clip key can put a person in front ("order": "front") or behind; otherwise `order` decides.
    if (order.length === 2) {
        const [back, front] = order;
        const wantsFront = (i) => entries[i].puppet.order === 'front';
        const wantsBack = (i) => entries[i].puppet.order === 'back';
        if ((wantsFront(back) && !wantsFront(front)) || (wantsBack(front) && !wantsBack(back))) order = [front, back];
    }
    const people = order.map(i => {
        const p = entries[i].puppet;
        return { key: String(i), parts: p.rig.parts.map(x => x.name), layers: p.layers || null };
    });
    const list = people.length === 2 ? pairDrawOrder(people) : people.flatMap(p => p.parts.map(part => ({ key: p.key, part })));
    for (const { key, part } of list) {
        const i = Number(key);
        drawPart(ctx, entries[i].puppet, posed[i], part);
    }
    ctx.restore();
}

/**
 * The face of an expression sprite, cut to the rig's face shape, ready to lay over the head. The expression sprite
 * must be the same size as the rig picture (it was made from the master by changing only the face).
 *
 * @param {(w: number, h: number) => any} makeCanvas
 * @param {object} rig
 * @param {any} expression the expression picture
 * @param {any} mask the rig's face mask picture (white where the face is), or null to use the whole box
 */
export function faceOverlay(makeCanvas, rig, expression, mask) {
    if (!rig.face || !expression) return null;
    const w = expression.naturalWidth ?? expression.width;
    const h = expression.naturalHeight ?? expression.height;
    if (Math.abs(w - rig.size[0]) > 1 || Math.abs(h - rig.size[1]) > 1) return null;
    const [x, y, bw, bh] = rig.face.box.map(Math.round);
    const c = makeCanvas(bw, bh);
    const g = c.getContext('2d');
    g.drawImage(expression, x, y, bw, bh, 0, 0, bw, bh);
    if (mask) {
        g.globalCompositeOperation = 'destination-in';
        g.drawImage(mask, 0, 0, bw, bh);
        g.globalCompositeOperation = 'source-over';
    }
    return c;
}
