import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { discoverStack } from '../src/core/discovery.js';
import { repositoryHygieneCheck, staticAnalysisCheck } from '../src/checks/static-analysis.js';
import type { CheckContext } from '../src/core/types.js';

async function contextFor(root: string): Promise<CheckContext> {
  const config = await loadConfig({ root, profile: 'god' });
  return {
    config,
    discovery: await discoverStack(root),
    artifactsDirectory: path.join(root, '.argus', 'runs', 'test'),
    log: () => undefined,
  };
}

describe('static checks', () => {
  it('redacts credentials and flags dangerous sinks', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-static-'));
    await mkdir(path.join(root, 'src'));
    const fakeCredential = 'AKIA' + 'ABCDEFGHIJKLMNOP';
    await writeFile(path.join(root, 'src', 'danger.ts'), `
const credential = '${fakeCredential}';
export function run(value: string) { return eval(value); }
element.innerHTML = input;
`);
    const check = await staticAnalysisCheck(await contextFor(root));
    expect(check.findings.map((item) => item.title)).toEqual(expect.arrayContaining([
      'AWS access key committed to source',
      'Dynamic code execution detected',
      'Raw HTML injection sink detected',
    ]));
    const secret = check.findings.find((item) => item.id.startsWith('secret-aws'));
    expect(secret?.evidence).not.toContain(fakeCredential);
    expect(secret?.severity).toBe('critical');
  });

  it('detects missing delivery safeguards and committed env files', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-hygiene-'));
    await writeFile(path.join(root, 'package.json'), '{}');
    await writeFile(path.join(root, '.env'), 'TOKEN=not-a-real-secret');
    const check = await repositoryHygieneCheck(await contextFor(root));
    const ids = check.findings.map((item) => item.id);
    expect(ids).toContain('hygiene-ci');
    expect(ids).toContain('hygiene-tests');
    expect(ids).toContain('hygiene-lockfile');
    expect(ids).toContain('hygiene-env:.env');
  });

  it('never reads source content from strict privacy deny paths', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-static-'));
    await mkdir(path.join(root, 'transcripts'));
    await writeFile(path.join(root, 'safe.ts'), 'export const safe = true;\n');
    await writeFile(path.join(root, 'transcripts', 'customer.ts'), 'const leaked = "AKIAABCDEFGHIJKLMNOP";\n');
    const check = await staticAnalysisCheck(await contextFor(root));
    expect(check.findings.some((item) => item.location?.path.includes('transcripts'))).toBe(false);
  });

  it.each(['parser_test.go', 'test_api.py', 'model_test.py'])(
    'does not report missing tests for a project containing %s',
    async (file) => {
      const root = await mkdtemp(path.join(os.tmpdir(), 'argus-hygiene-'));
      await writeFile(path.join(root, file), '');
      const check = await repositoryHygieneCheck(await contextFor(root));
      expect(check.findings.map((item) => item.id)).not.toContain('hygiene-tests');
    },
  );
});
