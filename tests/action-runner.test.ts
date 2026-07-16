import { describe, expect, it } from 'vitest';
import { buildActionArguments } from '../src/action-runner.js';

describe('GitHub Action runner', () => {
  it('builds a zero-key strict scan by default', () => {
    expect(buildActionArguments({ GITHUB_WORKSPACE: '/repo' })).toEqual([
      'scan', '--root', '/repo', '--profile', 'god', '--privacy', 'strict', '--trust',
    ]);
  });

  it('passes URL and config as literal process arguments without a shell', () => {
    expect(buildActionArguments({
      GITHUB_WORKSPACE: '/repo', ARGUS_INPUT_PROFILE: 'smoke', ARGUS_INPUT_PRIVACY: 'standard',
      ARGUS_INPUT_TRUST: 'false', ARGUS_INPUT_URL: 'http://127.0.0.1:8050', ARGUS_INPUT_CONFIG: 'qa.yaml',
    })).toEqual([
      'scan', '--root', '/repo', '--profile', 'smoke', '--privacy', 'standard',
      '--url', 'http://127.0.0.1:8050', '--config', 'qa.yaml',
    ]);
  });
});
