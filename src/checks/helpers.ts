import type { CheckResult, Finding } from '../core/types.js';

export function result(
  id: string,
  name: string,
  started: Date,
  findings: Finding[],
  options: {
    status?: CheckResult['status'];
    summary?: string;
    required?: boolean;
    artifacts?: string[];
    stdout?: string;
    stderr?: string;
  } = {},
): CheckResult {
  const finished = new Date();
  return {
    id,
    name,
    status: options.status ?? (findings.some((item) => ['blocker', 'critical', 'high'].includes(item.severity)) ? 'failed' : 'passed'),
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs: finished.getTime() - started.getTime(),
    findings,
    summary: options.summary ?? `${findings.length} finding${findings.length === 1 ? '' : 's'}.`,
    required: options.required ?? true,
    ...(options.artifacts ? { artifacts: options.artifacts } : {}),
    ...(options.stdout ? { stdout: options.stdout } : {}),
    ...(options.stderr ? { stderr: options.stderr } : {}),
  };
}

export function skipped(id: string, name: string, started: Date, summary: string, required = false): CheckResult {
  return result(id, name, started, [], { status: 'skipped', summary, required });
}
