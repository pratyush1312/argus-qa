import { describe, expect, it } from 'vitest';
import { calculateScore, isAtOrAbove, summarize } from '../src/core/scoring.js';
import { finding } from '../src/utils/fingerprint.js';
import type { CheckResult } from '../src/core/types.js';

const passedCheck: CheckResult = {
  id: 'unit', name: 'Unit tests', status: 'passed', startedAt: '', finishedAt: '', durationMs: 1,
  findings: [], required: true,
};

describe('quality scoring', () => {
  it('orders severities correctly', () => {
    expect(isAtOrAbove('critical', 'high')).toBe(true);
    expect(isAtOrAbove('medium', 'high')).toBe(false);
  });

  it('fails on a threshold breach even when numeric score is high', () => {
    const issue = finding({
      id: 'auth-gap', title: 'Authorization gap', description: 'Missing object check', severity: 'high',
      category: 'security', confidence: 'high', source: 'test', repairable: true,
    });
    const summary = summarize([issue], [passedCheck], { failOn: 'high', minimumScore: 50, allowSkippedRequiredChecks: false });
    expect(summary.score).toBeLessThan(100);
    expect(summary.passed).toBe(false);
    expect(summary.repairableFindings).toBe(1);
  });

  it('weights confidence and category without producing a negative score', () => {
    const issues = Array.from({ length: 20 }, (_, index) => finding({
      id: `critical-${index}`, title: 'Critical', description: 'Defect', severity: 'critical',
      category: 'security', confidence: 'high', source: 'test', repairable: false,
    }));
    expect(calculateScore(issues, [passedCheck])).toBe(0);
  });
});
