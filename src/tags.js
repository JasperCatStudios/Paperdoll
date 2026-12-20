/**
 * Reading solo action tags such as [wave] or [dance] from a reply, per speaker. WorldKit marks who speaks with
 * ⟦Name⟧ (or [[Name]]); text before the first marker belongs to the message's own character. Pair tags with a
 * partner ([hug:Elowen]) are WorldKit's and are not read here: WorldKit already pairs the two people up.
 */

const escape = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Splits a reply into each speaker's lines.
 * @returns {{ name: string, text: string }[]}
 */
export function splitSpeakers(text, ownName = '', marker = { open: '⟦', close: '⟧' }) {
    const open = marker?.open || '⟦';
    const close = marker?.close || '⟧';
    const one = (o, c) => `${escape(o)}\\s*((?:(?!${escape(c)})[^\\n]){1,60}?)\\s*${escape(c)}`;
    const alt = open === '[[' && close === ']]' ? one(open, close) : `${one(open, close)}|${one('[[', ']]')}`;
    const re = new RegExp(alt, 'gu');
    const out = [];
    let last = 0;
    let name = ownName;
    let m;
    const src = String(text ?? '');
    while ((m = re.exec(src))) {
        if (m.index > last) out.push({ name, text: src.slice(last, m.index) });
        name = (m[1] ?? m[2] ?? '').trim();
        last = m.index + m[0].length;
    }
    if (last < src.length) out.push({ name, text: src.slice(last) });
    return out.filter(p => p.text.trim());
}

/** The tags in some text with no partner: [wave], [dance], [happy dance] -> wave, dance, happy_dance. */
export function soloTags(text) {
    return [...String(text ?? '').matchAll(/\[\s*([A-Za-z][A-Za-z0-9 _-]{0,30}?)\s*\]/g)]
        .map(m => m[1].trim().toLowerCase().replace(/\s+/g, '_'))
        .filter(Boolean);
}

/**
 * Each speaker's newest solo action in a reply that a clip answers to.
 * @param {(tag: string) => object|null} clipFor finds a solo clip by tag, or null
 * @returns {Map<string, object>} lower-case speaker name -> clip
 */
export function soloActions(text, ownName, marker, clipFor) {
    const out = new Map();
    for (const part of splitSpeakers(text, ownName, marker)) {
        if (!part.name) continue;
        const tags = soloTags(part.text);
        for (let i = tags.length - 1; i >= 0; i--) {
            const clip = clipFor(tags[i]);
            if (clip) { out.set(part.name.toLowerCase(), clip); break; }
        }
    }
    return out;
}

/** WorldKit pair labels: hug_lead_right -> { action: 'hug', role: 'lead', side: 'right' }. */
export function pairLabel(label) {
    const m = /^(.+)_(lead|follow)_(left|right)$/.exec(String(label ?? '').toLowerCase());
    return m ? { action: m[1], role: m[2], side: m[3] } : null;
}
