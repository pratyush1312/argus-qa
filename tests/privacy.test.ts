import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/core/config.js';
import { protectCheckResults, redactSensitiveText, stripUrlSecrets } from '../src/core/privacy.js';
import { finding } from '../src/utils/fingerprint.js';

describe('strict privacy boundary', () => {
  it('removes URL credentials, queries, fragments, and token-shaped values', () => {
    const value = stripUrlSecrets('failed at https://alice:secret@example.com/customers/42?token=private#call');
    expect(value).toBe('failed at https://example.com/customers/42');
    expect(redactSensitiveText('Bearer abcdefghijklmnopqrstuvwxyz')).not.toContain('abcdefghijklmnopqrstuvwxyz');
  });

  it('removes raw evidence, command output, artifacts, and string metadata', async () => {
    const config = await loadConfig({ root: process.cwd() });
    const protectedChecks = protectCheckResults([{
      id: 'test', name: 'Test', status: 'failed', startedAt: '', finishedAt: '', durationMs: 1, required: true,
      command: 'test --customer Alice', stdout: 'customer transcript', stderr: 'Bearer abcdefghijklmnopqrstuvwxyz', artifacts: ['/tmp/customer.png'],
      findings: [finding({
        id: 'private', title: 'Failure', description: 'See https://example.com/call?customer=Alice', severity: 'high',
        category: 'tests', confidence: 'high', source: 'test', evidence: 'Alice said something private',
        metadata: { customer: 'Alice', count: 2 },
      })],
    }], config);
    const check = protectedChecks[0];
    expect(check?.command).toBeUndefined();
    expect(check?.stdout).toBeUndefined();
    expect(check?.stderr).toBeUndefined();
    expect(check?.artifacts).toEqual([]);
    expect(check?.findings[0]?.evidence).toBe('[redacted by strict privacy mode]');
    expect(check?.findings[0]?.description).toBe('See https://example.com/call');
    expect(check?.findings[0]?.metadata).toEqual({ count: 2 });
  });
});
