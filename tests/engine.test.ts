import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { scanProject } from '../src/core/engine.js';

describe('scan engine', () => {
  it('continues through skipped integration gates and returns one normalized report', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-engine-'));
    await mkdir(path.join(root, 'tests'));
    await writeFile(path.join(root, 'README.md'), '# Fixture');
    await writeFile(path.join(root, 'LICENSE'), 'MIT');
    await writeFile(path.join(root, 'SECURITY.md'), 'Report privately.');
    await writeFile(path.join(root, 'tests', 'smoke.test.js'), 'export const ok = true;');
    const config = await loadConfig({ root, profile: 'smoke' });
    config.web.enabled = false;
    config.api.enabled = false;
    config.reporters.formats = ['json'];
    const report = await scanProject(config, { includeSemanticReview: false });
    expect(report.schemaVersion).toBe('1.0');
    expect(report.checks.map((check) => check.id)).toEqual(expect.arrayContaining(['static-analysis', 'repository-hygiene', 'api-contract', 'web-experience']));
    expect(report.summary.checks.skipped).toBeGreaterThan(0);
    expect(report.runId).toMatch(/^\d{14}-[a-f0-9]{6}$/);
    expect(report.root).toBe('.');
    expect(report.discovery.root).toBe('.');
  });
});
