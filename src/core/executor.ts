import { execaCommand, type ResultPromise } from 'execa';
import type { CheckContext, CheckResult } from './types.js';
import { finding } from '../utils/fingerprint.js';

function truncate(value: string, maximum = 24_000): string {
  if (value.length <= maximum) return value;
  const head = value.slice(0, Math.floor(maximum * 0.6));
  const tail = value.slice(-Math.floor(maximum * 0.4));
  return `${head}\n\n… ${value.length - maximum} characters truncated …\n\n${tail}`;
}

export async function runCommandCheck(
  context: CheckContext,
  id: string,
  name: string,
  command: string,
  required = true,
): Promise<CheckResult> {
  const started = new Date();
  if (!context.config.execution.trustProject) {
    const finished = new Date();
    return {
      id,
      name,
      status: 'skipped',
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      durationMs: finished.getTime() - started.getTime(),
      findings: [],
      summary: 'Project execution is disabled. Re-run with --trust after reviewing the repository.',
      command,
      required,
    };
  }

  context.log(`Running ${name}: ${command}`);
  const strictEnvironment = context.config.privacy.mode === 'strict';
  let child: ResultPromise | undefined;
  try {
    child = execaCommand(command, {
      cwd: context.config.root,
      shell: true,
      reject: false,
      timeout: context.config.execution.timeoutMs,
      extendEnv: !strictEnvironment,
      ...(context.signal ? { cancelSignal: context.signal } : {}),
      env: {
        ...(strictEnvironment ? {
          PATH: process.env.PATH,
          HOME: process.env.HOME,
          TMPDIR: process.env.TMPDIR,
          LANG: process.env.LANG ?? 'C.UTF-8',
        } : {}),
        CI: 'true',
        FORCE_COLOR: '0',
        ARGUS_QA: '1',
        DO_NOT_TRACK: '1',
        NEXT_TELEMETRY_DISABLED: '1',
        GATSBY_TELEMETRY_DISABLED: '1',
        NUXT_TELEMETRY_DISABLED: '1',
      },
    });
    const result = await child;
    const finished = new Date();
    const stderr = String(result.stderr ?? '');
    const stdout = String(result.stdout ?? '');
    const output = truncate(`${stderr}\n${stdout}`.trim());
    return {
      id,
      name,
      status: result.exitCode === 0 ? 'passed' : 'failed',
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      durationMs: finished.getTime() - started.getTime(),
      findings: result.exitCode === 0 ? [] : [finding({
        id: `${id}:failed`,
        title: `${name} failed`,
        description: `${command} exited with code ${result.exitCode ?? 'unknown'}.`,
        severity: id.includes('test') || id.includes('build') ? 'high' : 'medium',
        category: id.includes('test') || id.includes('coverage') ? 'tests' : 'code',
        confidence: 'high',
        source: 'project-command',
        evidence: output,
        remediation: `Diagnose the first root-cause error, make the smallest safe correction, and rerun ${command}.`,
        repairable: true,
        metadata: { command, exitCode: result.exitCode },
      })],
      summary: result.exitCode === 0 ? `${name} passed.` : `${name} exited with code ${result.exitCode ?? 'unknown'}.`,
      command,
      stdout: truncate(String(result.stdout ?? '')),
      stderr: truncate(String(result.stderr ?? '')),
      required,
    };
  } catch (error) {
    child?.kill();
    const finished = new Date();
    const message = error instanceof Error ? error.message : String(error);
    return {
      id,
      name,
      status: 'error',
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      durationMs: finished.getTime() - started.getTime(),
      findings: [finding({
        id: `${id}:error`,
        title: `${name} could not run`,
        description: message,
        severity: 'high',
        category: 'operations',
        confidence: 'high',
        source: 'project-command',
        remediation: `Confirm the toolchain is installed and that ${command} is correct for this repository.`,
        repairable: false,
      })],
      summary: `${name} could not complete: ${message}`,
      command,
      stderr: truncate(message),
      required,
    };
  }
}
