import { mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';

describe('loadConfig', () => {
  it('builds secure defaults', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-config-'));
    const config = await loadConfig({ root });
    expect(config.execution.trustProject).toBe(false);
    expect(config.privacy.mode).toBe('strict');
    expect(config.privacy.captureScreenshots).toBe(false);
    expect(config.intelligence.enabled).toBe(false);
    expect(config.repair.enabled).toBe(false);
    expect(config.qualityGate.failOn).toBe('high');
    expect(config.web.accessibilityStandard).toBe('wcag22aa');
  });

  it('keeps external AI opt-in incompatible with strict privacy', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-config-'));
    await expect(loadConfig({ root, intelligence: true })).rejects.toThrow('Strict privacy mode');
    const config = await loadConfig({ root, intelligence: true, privacyMode: 'standard' });
    expect(config.intelligence.enabled).toBe(true);
    expect(config.privacy.mode).toBe('standard');
  });

  it('applies god profile and CLI overrides over YAML', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-config-'));
    await writeFile(path.join(root, 'argus.config.yaml'), `
version: 1
profile: smoke
qualityGate:
  minimumScore: 75
web:
  baseUrl: http://localhost:4321
`);
    const config = await loadConfig({ root, profile: 'god', trustProject: true, baseUrl: 'http://localhost:9999' });
    expect(config.profile).toBe('god');
    expect(config.web.browsers).toEqual(['chromium', 'firefox', 'webkit']);
    expect(config.web.viewports).toHaveLength(3);
    expect(config.execution.trustProject).toBe(true);
    expect(config.web.baseUrl).toBe('http://localhost:9999');
    expect(config.qualityGate.minimumScore).toBe(75);
  });

  it('rejects invalid configuration', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-config-'));
    await writeFile(path.join(root, 'argus.config.yaml'), 'version: 1\nqualityGate:\n  minimumScore: 101\n');
    await expect(loadConfig({ root })).rejects.toThrow();
  });
});
