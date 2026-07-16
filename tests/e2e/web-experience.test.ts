import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { mkdtemp } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/core/config.js';
import { webExperienceCheck } from '../../src/checks/web-experience.js';
import type { CheckContext, StackDiscovery } from '../../src/core/types.js';

let server: Server;
let url: string;

beforeAll(async () => {
  server = createServer((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Argus fixture</title></head><body><main><h1>Ready</h1><button type="button" style="min-width:44px;min-height:44px">Run QA</button></main></body></html>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Fixture server did not expose a TCP address.');
  url = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  server.close();
  await once(server, 'close');
});

describe('real browser quality gate', () => {
  it('audits a healthy page with Playwright and axe', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-e2e-'));
    const config = await loadConfig({ root, profile: 'smoke', baseUrl: url });
    config.web.enabled = true;
    config.privacy.mode = 'standard';
    config.privacy.captureScreenshots = true;
    config.privacy.storeArtifacts = true;
    config.privacy.redactEvidence = false;
    config.web.browsers = ['chromium'];
    config.web.visualRegression = false;
    config.web.lighthouse.enabled = false;
    const discovery: StackDiscovery = {
      root, languages: ['HTML'], frameworks: [], commands: {}, hasWebApp: true,
      apiSpecifications: [], testFiles: [], sourceFiles: [], manifests: [], ciProviders: [],
    };
    const context: CheckContext = { config, discovery, artifactsDirectory: path.join(root, '.argus', 'e2e'), log: () => undefined };
    const check = await webExperienceCheck(context);
    expect(check.status).toBe('passed');
    expect(check.findings.filter((finding) => ['blocker', 'critical', 'high'].includes(finding.severity))).toEqual([]);
    expect(check.artifacts?.some((artifact) => artifact.endsWith('.png'))).toBe(true);
  });
});
