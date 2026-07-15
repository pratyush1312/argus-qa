import { mkdtemp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { projectCommandChecks } from '../src/checks/project-commands.js';
import type { CheckContext, StackDiscovery } from '../src/core/types.js';

function discovery(root: string): StackDiscovery {
  return { root, languages: [], frameworks: [], commands: {}, hasWebApp: false, apiSpecifications: [], testFiles: [], sourceFiles: [], manifests: [], ciProviders: [] };
}

describe('project command checks', () => {
  it('runs trusted configured commands and captures failures as repairable findings', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-command-'));
    const config = await loadConfig({ root, trustProject: true });
    config.commands = {
      lint: 'node -e "process.exit(0)"',
      typecheck: 'off',
      test: 'node -e "console.error(\'broken test\'); process.exit(1)"',
      coverage: 'off',
      build: 'node -e "process.exit(0)"',
    };
    const context: CheckContext = { config, discovery: discovery(root), artifactsDirectory: root, log: () => undefined };
    const checks = await projectCommandChecks(context);
    expect(checks.find((check) => check.id === 'project-lint')?.status).toBe('passed');
    const test = checks.find((check) => check.id === 'project-test');
    expect(test?.status).toBe('failed');
    expect(test?.findings[0]?.repairable).toBe(true);
    expect(test?.findings[0]?.evidence).toContain('broken test');
  });

  it('does not execute project code without trust', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-command-'));
    const config = await loadConfig({ root });
    config.commands = { lint: 'node -e "process.exit(99)"' };
    const context: CheckContext = { config, discovery: discovery(root), artifactsDirectory: root, log: () => undefined };
    const checks = await projectCommandChecks(context);
    expect(checks.find((check) => check.id === 'project-lint')?.status).toBe('skipped');
  });
});
