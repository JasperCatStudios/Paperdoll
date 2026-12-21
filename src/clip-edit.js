/**
 * Editing a clip as plain data, for the animator. A clip file is { clip, title, aliases, seconds, loop, repeat, idle,
 * solo|lead|follow: [keys], targets, layers }; a key is { t, <channel>: value, layers?, order? }. These helpers change
 * that data; readClip (rig-core.js) turns it into something the player can play.
 */

import { readClip } from './rig-core.js';

export const KEY_SNAP = 0.02; // seconds: a key this close to the playhead is "the key here"

export function newClip(kind = 'solo') {
    const base = { paperdoll_clip: 1, clip: 'my_clip', title: 'My clip', aliases: [], seconds: 2, loop: kind === 'solo', repeat: 1, idle: true };
    if (kind === 'pair') return { ...base, lead: [{ t: 0 }], follow: [{ t: 0 }], targets: {}, loop: false };
    return { ...base, solo: [{ t: 0 }], targets: {} };
}

export function kindOf(raw) {
    return Array.isArray(raw?.lead) || Array.isArray(raw?.follow) ? (Array.isArray(raw?.solo) ? 'both' : 'pair') : 'solo';
}

/** Turns a clip into one or two people (keeping keys that still fit). */
export function setKind(raw, kind) {
    const out = structuredClone(raw);
    if (kind === 'pair') {
        out.lead ||= structuredClone(out.solo || [{ t: 0 }]);
        out.follow ||= [{ t: 0 }];
        delete out.solo;
        if (out.targets) delete out.targets.solo;
    } else {
        out.solo ||= structuredClone(out.lead || [{ t: 0 }]).map(k => { const { layers, order, ...rest } = k; return rest; });
        delete out.lead; delete out.follow; delete out.layers;
        if (out.targets) { delete out.targets.lead; delete out.targets.follow; }
    }
    return out;
}

export function keysOf(raw, role) {
    return Array.isArray(raw?.[role]) ? raw[role] : [];
}

export function keyIndexAt(raw, role, t, snap = KEY_SNAP) {
    return keysOf(raw, role).findIndex(k => Math.abs(Number(k.t) - t) <= snap);
}

function sortKeys(list) {
    list.sort((a, b) => a.t - b.t);
    return list;
}

const round = (v, places = 3) => Math.round(v * 10 ** places) / 10 ** places;

/** Sets one channel at time t: in the key there, or in a new key. */
export function setChannel(raw, role, t, channel, value) {
    const out = structuredClone(raw);
    out[role] ||= [];
    let i = keyIndexAt(out, role, t);
    if (i < 0) { out[role].push({ t: round(t, 2) }); sortKeys(out[role]); i = keyIndexAt(out, role, t); }
    if (value === null || value === undefined || Number.isNaN(value)) delete out[role][i][channel];
    else out[role][i][channel] = round(Number(value), channel.startsWith('root_x') || channel.startsWith('root_y') || channel.startsWith('reach_') ? 4 : 2);
    return out;
}

/** Adds a key at t holding every channel as it is there now (so later edits elsewhere do not move this pose). */
export function addKey(raw, role, t, channels) {
    const out = structuredClone(raw);
    out[role] ||= [];
    const i = keyIndexAt(out, role, t);
    const key = i >= 0 ? out[role][i] : { t: round(t, 2) };
    for (const [c, v] of Object.entries(channels || {})) key[c] = round(v, c.startsWith('root_x') || c.startsWith('root_y') || c.startsWith('reach_') ? 4 : 2);
    if (i < 0) out[role].push(key);
    sortKeys(out[role]);
    return out;
}

export function deleteKey(raw, role, t) {
    const out = structuredClone(raw);
    const i = keyIndexAt(out, role, t);
    if (i >= 0 && keysOf(out, role).length > 1) out[role].splice(i, 1);
    return out;
}

/** A part's layer from time t on, for one person of a pair: behind_partner, over_partner, normal, or '' to clear. */
export function setLayer(raw, role, t, part, where) {
    const out = structuredClone(raw);
    out[role] ||= [];
    let i = keyIndexAt(out, role, t);
    if (i < 0) { out[role].push({ t: round(t, 2) }); sortKeys(out[role]); i = keyIndexAt(out, role, t); }
    const key = out[role][i];
    key.layers ||= {};
    if (where) key.layers[part] = where; else delete key.layers[part];
    if (!Object.keys(key.layers).length) delete key.layers;
    return out;
}

/** A hand's shape from time t on (a name from the rig's hand shapes, 'normal' for the master's own hand, '' to clear). */
export function setHand(raw, role, t, hand, shape) {
    const out = structuredClone(raw);
    out[role] ||= [];
    let i = keyIndexAt(out, role, t);
    if (i < 0) { out[role].push({ t: round(t, 2) }); sortKeys(out[role]); i = keyIndexAt(out, role, t); }
    const key = out[role][i];
    key.hands ||= {};
    if (shape) key.hands[hand] = shape; else delete key.hands[hand];
    if (!Object.keys(key.hands).length) delete key.hands;
    return out;
}

export function setOrder(raw, role, t, order) {
    const out = structuredClone(raw);
    out[role] ||= [];
    let i = keyIndexAt(out, role, t);
    if (i < 0) { out[role].push({ t: round(t, 2) }); sortKeys(out[role]); i = keyIndexAt(out, role, t); }
    if (order) out[role][i].order = order; else delete out[role][i].order;
    return out;
}

export function setTarget(raw, role, hand, where) {
    const out = structuredClone(raw);
    out.targets ||= {};
    out.targets[role] ||= {};
    if (where) out.targets[role][hand] = where; else delete out.targets[role][hand];
    if (!Object.keys(out.targets[role]).length) delete out.targets[role];
    return out;
}

/** Moves every key that would fall past a shorter clip to its new end. */
export function setSeconds(raw, seconds) {
    const out = structuredClone(raw);
    out.seconds = Math.max(0.1, Math.min(60, Number(seconds) || 1));
    for (const role of ['solo', 'lead', 'follow']) {
        for (const k of keysOf(out, role)) if (k.t > out.seconds) k.t = out.seconds;
    }
    return out;
}

/** The clip as it is saved: clean name and aliases, keys sorted, empty keys (except at 0) dropped. */
export function cleanClip(raw) {
    const out = structuredClone(raw);
    out.paperdoll_clip = 1;
    out.clip = String(out.clip || 'my_clip').trim().toLowerCase().replace(/\s+/g, '_').replace(/[^a-z0-9_-]/g, '').slice(0, 40) || 'my_clip';
    out.aliases = (Array.isArray(out.aliases) ? out.aliases : String(out.aliases || '').split(','))
        .map(a => String(a).trim().toLowerCase().replace(/\s+/g, '_')).filter(a => /^[a-z0-9_-]{1,40}$/.test(a) && a !== out.clip);
    for (const role of ['solo', 'lead', 'follow']) {
        if (!Array.isArray(out[role])) continue;
        out[role] = sortKeys(out[role].filter(k => k.t === 0 || Object.keys(k).length > 1));
    }
    if (out.targets && !Object.keys(out.targets).length) delete out.targets;
    return out;
}

/** The clip ready to play, and what is wrong with it. */
export function compile(raw) {
    return readClip(cleanClip(raw));
}
