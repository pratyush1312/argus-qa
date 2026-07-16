import { mkdtemp, readFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { writeHtmlReport } from '../src/reporters/html.js';
import { writeSarifReport } from '../src/reporters/sarif.js';
import { writeReports } from '../src/reporters/index.js';
import { consoleReport } from '../src/reporters/console.js';
import { finding } from '../src/utils/fingerprint.js';
import type { ArgusConfig, RunReport } from '../src/core/types.js';

function report(root: string): RunReport {
  const issue = finding({
    id: 'xss:src/app.ts:4', title: '<script> is unsafe', description: 'Unsafe & unescaped', severity: 'high',
    category: 'security', confidence: 'high', source: 'test', location: { path: 'src/app.ts', line: 4 },
    evidence: '<script>alert(1)</script>', remediation: 'Escape output.', repairable: true,
  });
  return {
    schemaVersion: '1.0', runId: 'test', startedAt: '', finishedAt: '', durationMs: 1, root, profile: 'god',
    discovery: { root, languages: ['TypeScript'], frameworks: [], commands: {}, hasWebApp: false, apiSpecifications: [], testFiles: [], sourceFiles: [], manifests: [], ciProviders: [] },
    config: {
      version: 1, profile: 'god', qualityGate: { failOn: 'high', minimumScore: 90, allowSkippedRequiredChecks: false },
      execution: { trustProject: false, timeoutMs: 1000, concurrency: 1 }, commands: {},
      privacy: { mode: 'strict', denyPaths: [], redactEvidence: true, captureScreenshots: false, storeArtifacts: false, allowExternalNetwork: false, allowedOrigins: [] },
      web: { enabled: false, baseUrl: 'http://localhost:3000', startCommand: null, routeLimit: 1, browsers: ['chromium'], viewports: [{ name: 'desktop', width: 1280, height: 800 }], accessibilityStandard: 'wcag22aa', visualRegression: false, updateSnapshots: false, lighthouse: { enabled: false, performance: 80, accessibility: 100, bestPractices: 90, seo: 85 } },
      api: { enabled: false, specification: 'auto', baseUrl: null, safeMethodsOnly: true },
      intelligence: { enabled: false, model: 'gpt-5.6-sol', reasoningEffort: 'xhigh', maximumFiles: 10, maximumScreenshots: 0 },
      repair: { enabled: false, provider: 'openai', model: 'gpt-5.6-sol', reasoningEffort: 'xhigh', maxIterations: 3, minimumImprovement: 1, denyPaths: [] },
      reporters: { directory: '.argus', formats: ['html'] },
    },
    checks: [], findings: [issue],
    summary: { score: 86, passed: false, checks: { passed: 0, failed: 0, skipped: 0, error: 0 }, severities: { blocker: 0, critical: 0, high: 1, medium: 0, low: 0, info: 0 }, categories: { security: 1 }, repairableFindings: 1 },
  };
}

describe('reporters', () => {
  it('escapes evidence in the standalone HTML dashboard', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-report-'));
    const destination = path.join(root, 'report.html');
    await writeHtmlReport(report(root), destination);
    const html = await readFile(destination, 'utf8');
    expect(html).toContain('&lt;script&gt; is unsafe');
    expect(html).not.toContain('<script>alert(1)</script>');
  });

  it('writes SARIF with stable fingerprints and source locations', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-report-'));
    const destination = path.join(root, 'report.sarif');
    await writeSarifReport(report(root), destination);
    const sarif = JSON.parse(await readFile(destination, 'utf8')) as { runs: Array<{ results: Array<{ partialFingerprints: unknown; locations: unknown[] }> }> };
    expect(sarif.runs[0]?.results[0]?.partialFingerprints).toBeTruthy();
    expect(sarif.runs[0]?.results[0]?.locations).toHaveLength(1);
  });

  it('writes the configured report bundle and renders a console verdict', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-report-'));
    const current = report(root);
    const config: ArgusConfig = { ...current.config, root, reporters: { directory: '.argus/reports', formats: ['html', 'json', 'sarif'] } };
    const artifacts = await writeReports(current, config);
    expect(artifacts.html).toBeTruthy();
    expect(artifacts.json).toBeTruthy();
    expect(artifacts.sarif).toBeTruthy();
    expect(consoleReport(current)).toContain('ARGUS QA');
    expect(consoleReport(current)).toContain('Score');
  });
});
