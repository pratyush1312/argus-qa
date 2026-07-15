import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execa } from 'execa';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { applyProposal, assertRepairableRepository, rollbackPatch } from '../src/repair/transaction.js';

async function repository(): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'argus-git-'));
  await execa('git', ['init'], { cwd: root });
  await execa('git', ['config', 'user.email', 'argus@example.invalid'], { cwd: root });
  await execa('git', ['config', 'user.name', 'Argus Test'], { cwd: root });
  await writeFile(path.join(root, 'hello.txt'), 'before\n');
  await execa('git', ['add', 'hello.txt'], { cwd: root });
  await execa('git', ['commit', '-m', 'initial'], { cwd: root });
  return root;
}

describe('transactional repair', () => {
  it('applies and reverses a verified patch', async () => {
    const root = await repository();
    const config = await loadConfig({ root, repair: true });
    const patch = `diff --git a/hello.txt b/hello.txt
index 90be1ed..3b18e51 100644
--- a/hello.txt
+++ b/hello.txt
@@ -1 +1 @@
-before
+after
`;
    await assertRepairableRepository(root);
    const applied = await applyProposal(config, { summary: 'Change text', patch, targetFindingIds: ['x'], verification: [] }, path.join(root, '.argus'), 1);
    expect(await readFile(path.join(root, 'hello.txt'), 'utf8')).toBe('after\n');
    expect(applied.files).toEqual(['hello.txt']);
    await rollbackPatch(root, patch);
    expect(await readFile(path.join(root, 'hello.txt'), 'utf8')).toBe('before\n');
  });

  it('blocks protected paths', async () => {
    const root = await repository();
    await writeFile(path.join(root, '.env'), 'before\n');
    await execa('git', ['add', '.env'], { cwd: root, reject: false });
    const config = await loadConfig({ root, repair: true });
    const patch = `diff --git a/.env b/.env
--- a/.env
+++ b/.env
@@ -1 +1 @@
-before
+after
`;
    await expect(applyProposal(config, { summary: 'Bad', patch, targetFindingIds: ['x'], verification: [] }, path.join(root, '.argus'), 1))
      .rejects.toThrow('protected path');
  });
});
