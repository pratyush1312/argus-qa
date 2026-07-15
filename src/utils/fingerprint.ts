import { createHash, randomBytes } from 'node:crypto';
import type { Category, Finding, Severity } from '../core/types.js';

export function fingerprint(parts: Array<string | number | undefined>): string {
  return createHash('sha256')
    .update(parts.filter((part) => part !== undefined).join('\u001f'))
    .digest('hex')
    .slice(0, 20);
}

export function finding(input: Omit<Finding, 'fingerprint'>): Finding {
  return {
    ...input,
    fingerprint: fingerprint([
      input.id,
      input.category,
      input.location?.path,
      input.location?.line,
      input.evidence,
    ]),
  };
}

export function runId(now = new Date()): string {
  const timestamp = now.toISOString().replace(/[-:.TZ]/g, '').slice(0, 14);
  return `${timestamp}-${randomBytes(3).toString('hex')}`;
}

export const severityWeight: Record<Severity, number> = {
  blocker: 30,
  critical: 20,
  high: 10,
  medium: 4,
  low: 1,
  info: 0,
};

export const categoryWeight: Record<Category, number> = {
  code: 1,
  tests: 1.2,
  security: 1.4,
  'supply-chain': 1.3,
  ui: 1,
  ux: 1,
  accessibility: 1.2,
  performance: 0.8,
  api: 1.1,
  'ai-safety': 1.3,
  operations: 0.9,
};
