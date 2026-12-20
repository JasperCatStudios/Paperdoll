/** Runs tools/build_rig.py on the demo's See-through-style layers and its cutout. Skipped without Python + Pillow + NumPy. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readRig } from '../src/rig-core.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const py = ['python3', 'python'].find(p => spawnSync(p, ['-c', 'import PIL, numpy'], { encoding: 'utf8' }).status === 0);
const src = join(root, 'demo', 'source');

for (const mode of ['layers', 'cutout']) {
    test(`build_rig.py builds a readable rig in ${mode} mode`, { skip: !py && 'needs Python with Pillow and NumPy' }, () => {
        const out = join(mkdtempSync(join(tmpdir(), 'paperdoll-')), 'rig');
        const args = [join(root, 'tools', 'build_rig.py'), '--pose', join(src, 'pip_demo_pose.json'), '--out', out, '--name', 'Pip'];
        if (mode === 'layers') args.push('--layers', join(src, 'pip_demo_layers.json'), '--master', join(src, 'pip-master.png'));
        else args.push('--cutout', join(src, 'pip-master-transparent.png'));
        const r = spawnSync(py, args, { encoding: 'utf8' });
        assert.equal(r.status, 0, r.stderr + r.stdout);
        const { rig, problems } = readRig(JSON.parse(readFileSync(join(out, 'rig.json'), 'utf8')));
        assert.ok(rig, problems.join(' '));
        assert.deepEqual(problems, []);
        for (const p of rig.parts) if (!p.overlay) assert.ok(existsSync(join(out, p.file)), p.file);
        assert.ok(existsSync(join(out, 'preview.png')));
        assert.ok(rig.face, 'a face box for expressions');
    });
}

test('build_rig.py refuses a picture with no transparency in quick mode', { skip: !py && 'needs Python' }, () => {
    const out = join(mkdtempSync(join(tmpdir(), 'paperdoll-')), 'rig');
    const r = spawnSync(py, [join(root, 'tools', 'build_rig.py'), '--pose', join(src, 'pip_demo_pose.json'), '--cutout', join(src, 'pip-master.png'), '--out', out], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /no transparency/);
});
