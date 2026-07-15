import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { buildContextPack } from '../src/core/context-pack.js';
import { discoverStack } from '../src/core/discovery.js';
import { finding } from '../src/utils/fingerprint.js';

describe('context pack', () => {
  it('prioritizes finding locations and bounds selected source', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-context-'));
    await mkdir(path.join(root, 'src'));
    await writeFile(path.join(root, 'package.json'), '{}');
    await writeFile(path.join(root, 'src', 'auth.ts'), 'export function authorize() { return false; }');
    await writeFile(path.join(root, 'src', 'other.ts'), 'export const value = 1;');
    const discovery = await discoverStack(root);
    const issue = finding({
      id: 'auth', title: 'Auth defect', description: 'Broken', severity: 'high', category: 'security',
      confidence: 'high', source: 'test', location: { path: 'src/auth.ts', line: 1 }, repairable: true,
    });
    const pack = await buildContextPack({ root, discovery, findings: [issue], maximumFiles: 2, maximumScreenshots: 0 });
    expect(pack.files[0]).toBe('src/auth.ts');
    expect(pack.text).toContain('<file path="src/auth.ts">');
    expect(pack.text).toContain('Auth defect');
    expect(pack.screenshots).toEqual([]);
  });
});
