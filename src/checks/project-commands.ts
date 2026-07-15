import type { CheckContext, CheckResult } from '../core/types.js';
import { runCommandCheck } from '../core/executor.js';
import { skipped } from './helpers.js';

const orderedCommands = [
  { key: 'lint', name: 'Lint', required: true },
  { key: 'typecheck', name: 'Type checking', required: true },
  { key: 'test', name: 'Automated tests', required: true },
  { key: 'coverage', name: 'Coverage', required: false },
  { key: 'build', name: 'Production build', required: true },
] as const;

export async function projectCommandChecks(context: CheckContext): Promise<CheckResult[]> {
  const results: CheckResult[] = [];
  for (const descriptor of orderedCommands) {
    const configured = context.config.commands[descriptor.key];
    const command = configured === 'auto' || configured === undefined
      ? context.discovery.commands[descriptor.key]
      : configured === 'off' ? undefined : configured;
    if (!command) {
      const now = new Date();
      results.push(skipped(
        `project-${descriptor.key}`,
        descriptor.name,
        now,
        `No ${descriptor.key} command was discovered or configured.`,
        descriptor.required && descriptor.key !== 'typecheck',
      ));
      continue;
    }
    results.push(await runCommandCheck(context, `project-${descriptor.key}`, descriptor.name, command, descriptor.required));
  }
  return results;
}
