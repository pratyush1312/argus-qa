import { CATEGORIES, SEVERITIES, type Category, type CheckResult, type Finding, type QualityGate, type RunSummary, type Severity } from './types.js';
import { categoryWeight, severityWeight } from '../utils/fingerprint.js';

const severityIndex = new Map(SEVERITIES.map((severity, index) => [severity, index]));

export function isAtOrAbove(severity: Severity, threshold: Severity): boolean {
  return (severityIndex.get(severity) ?? Number.POSITIVE_INFINITY)
    <= (severityIndex.get(threshold) ?? Number.NEGATIVE_INFINITY);
}

export function calculateScore(findings: Finding[], checks: CheckResult[]): number {
  const findingPenalty = findings.reduce((total, item) => {
    const confidenceMultiplier = item.confidence === 'high' ? 1 : item.confidence === 'medium' ? 0.7 : 0.35;
    return total + severityWeight[item.severity] * categoryWeight[item.category] * confidenceMultiplier;
  }, 0);
  const failedChecks = checks.filter((check) => check.required && (check.status === 'failed' || check.status === 'error')).length;
  return Math.max(0, Math.round(100 - Math.min(100, findingPenalty + failedChecks * 8)));
}

export function summarize(findings: Finding[], checks: CheckResult[], gate: QualityGate): RunSummary {
  const severities = Object.fromEntries(SEVERITIES.map((severity) => [severity, 0])) as Record<Severity, number>;
  const categories: Partial<Record<Category, number>> = {};
  for (const category of CATEGORIES) categories[category] = 0;
  for (const item of findings) {
    severities[item.severity] += 1;
    categories[item.category] = (categories[item.category] ?? 0) + 1;
  }
  const statusKeys = ['passed', 'failed', 'skipped', 'error'] as const;
  const checkCounts = Object.fromEntries(statusKeys.map((status) => [status, checks.filter((check) => check.status === status).length])) as Record<(typeof statusKeys)[number], number>;
  const score = calculateScore(findings, checks);
  const thresholdBreach = findings.some((item) => isAtOrAbove(item.severity, gate.failOn));
  const requiredFailure = checks.some((check) => check.required && ['failed', 'error'].includes(check.status));
  const requiredSkip = !gate.allowSkippedRequiredChecks && checks.some((check) => check.required && check.status === 'skipped');
  return {
    score,
    passed: score >= gate.minimumScore && !thresholdBreach && !requiredFailure && !requiredSkip,
    checks: checkCounts,
    severities,
    categories,
    repairableFindings: findings.filter((item) => item.repairable).length,
  };
}
