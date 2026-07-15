import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { apiContractCheck } from '../src/checks/api-contract.js';
import { loadConfig } from '../src/core/config.js';
import { discoverStack } from '../src/core/discovery.js';
import type { CheckContext } from '../src/core/types.js';

async function context(root: string): Promise<CheckContext> {
  const config = await loadConfig({ root });
  config.api.enabled = true;
  return { config, discovery: await discoverStack(root), artifactsDirectory: path.join(root, '.argus'), log: () => undefined };
}

describe('API contract review', () => {
  it('detects duplicate IDs, undocumented responses and missing mutating security', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-api-'));
    await writeFile(path.join(root, 'openapi.yaml'), `
openapi: 3.1.0
info: { title: Example, version: 1.0.0 }
paths:
  /users:
    get:
      operationId: users
      responses: {}
    post:
      operationId: users
      responses:
        '201': { description: Created }
`);
    const check = await apiContractCheck(await context(root));
    const titles = check.findings.map((item) => item.title);
    expect(titles).toContain('API operation has no documented responses');
    expect(titles).toContain('Duplicate API operationId');
    expect(titles).toContain('Mutating API operation has no declared security requirement');
  });

  it('reports an invalid API document', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-api-'));
    await writeFile(path.join(root, 'openapi.yaml'), 'openapi: [broken');
    const check = await apiContractCheck(await context(root));
    expect(check.findings[0]?.id).toBe('api-invalid-document');
    expect(check.status).toBe('failed');
  });

  it('skips when no contract is present', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-api-'));
    const config = await loadConfig({ root });
    const check = await apiContractCheck({ config, discovery: await discoverStack(root), artifactsDirectory: root, log: () => undefined });
    expect(check.status).toBe('skipped');
  });
});
