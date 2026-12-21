/**
 * Fetching rigs and clips in the browser. A character's rig lives in its SillyTavern sprite folder, in a rig/ folder:
 * /characters/<sprite folder>/rig/rig.json, served by SillyTavern like the sprites themselves.
 */

import { readRig, readClip } from './rig-core.js';

/** folder -> Promise<{ rig, images, mask, problems } | null> */
const rigs = new Map();
/** expression picture url -> Promise<HTMLImageElement|null> */
const pictures = new Map();

function encodePath(folder) {
    return String(folder).split('/').filter(Boolean).map(encodeURIComponent).join('/');
}

export function rigUrl(folder, sub = 'rig') {
    return `/characters/${encodePath(folder)}/${encodeURIComponent(sub)}/`;
}

export function loadPicture(url) {
    if (!url) return Promise.resolve(null);
    if (!pictures.has(url)) {
        pictures.set(url, new Promise(resolve => {
            const img = new Image();
            img.decoding = 'async';
            img.onload = () => resolve(img);
            img.onerror = () => resolve(null);
            img.src = url;
        }));
    }
    return pictures.get(url);
}

/**
 * A character's rig, read once per session (forgetRigs() reads them again). No rig folder is null, quietly; a rig
 * folder that cannot be used is null with its problems kept for the status line.
 */
export function rigFor(base) {
    if (!base) return Promise.resolve(null);
    if (!rigs.has(base)) {
        rigs.set(base, (async () => {
            let raw;
            try {
                const res = await fetch(`${base}rig.json`, { cache: 'no-cache' });
                if (!res.ok) return null;
                raw = await res.json();
            } catch {
                return null;
            }
            const { rig, problems } = readRig(raw);
            if (!rig) return { rig: null, problems, base };
            const images = {};
            const missing = [];
            await Promise.all(rig.parts.filter(p => !p.overlay).map(async p => {
                const img = await loadPicture(base + encodeURIComponent(p.file));
                if (img) images[p.name] = img; else missing.push(p.file);
            }));
            await Promise.all(Object.entries(rig.hands || {}).flatMap(([shape, byHand]) => Object.entries(byHand).map(async ([part, pic]) => {
                const img = await loadPicture(base + encodeURIComponent(pic.file));
                if (img) images[`${part}:${shape}`] = img; else missing.push(pic.file);
            })));
            if (missing.length) problems.push(`Could not load ${missing.join(', ')}.`);
            const mask = rig.face?.mask ? await loadPicture(base + encodeURIComponent(rig.face.mask)) : null;
            return { rig, images, mask, problems, base };
        })());
    }
    return rigs.get(base);
}

export function forgetRigs() {
    rigs.clear();
    pictures.clear();
}

/** What has been looked up so far, for the status line. */
export async function rigReport() {
    const out = [];
    for (const [base, p] of rigs) {
        const r = await p;
        out.push({ base, ok: Boolean(r?.rig), name: r?.rig?.name || '', problems: r?.problems || [], missing: !r });
    }
    return out;
}

/** The clips shipped in the extension's clips/ folder. */
export async function loadClips(extensionBase) {
    const out = [];
    const problems = [];
    try {
        const index = await (await fetch(`${extensionBase}clips/index.json`, { cache: 'no-cache' })).json();
        for (const file of index.clips || []) {
            try {
                const raw = await (await fetch(`${extensionBase}clips/${encodeURIComponent(file)}`, { cache: 'no-cache' })).json();
                const { clip, problems: p } = readClip(raw);
                if (clip) out.push(clip);
                problems.push(...p.map(x => `${file}: ${x}`));
            } catch (err) {
                problems.push(`${file}: ${err.message || err}`);
            }
        }
    } catch (err) {
        problems.push(`clips/index.json: ${err.message || err}`);
    }
    return { clips: out, problems };
}
