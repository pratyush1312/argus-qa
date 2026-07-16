import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

type ActionEnvironment = Record<string, string | undefined>;

function choice(value: string | undefined, allowed: string[], fallback: string, name: string): string {
  const selected = value ?? fallback;
  if (!allowed.includes(selected)) throw new Error(`${name} must be one of: ${allowed.join(', ')}`);
  return selected;
}

function enabled(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error('Boolean action inputs must be true or false.');
}

export function buildActionArguments(environment: ActionEnvironment): string[] {
  const root = environment.GITHUB_WORKSPACE;
  if (!root) throw new Error('GITHUB_WORKSPACE is required.');
  const profile = choice(environment.ARGUS_INPUT_PROFILE, ['smoke', 'balanced', 'god'], 'god', 'profile');
  const privacy = choice(environment.ARGUS_INPUT_PRIVACY, ['strict', 'standard'], 'strict', 'privacy');
  const arguments_ = ['scan', '--root', root, '--profile', profile, '--privacy', privacy];
  if (enabled(environment.ARGUS_INPUT_TRUST, true)) arguments_.push('--trust');
  if (environment.ARGUS_INPUT_URL) arguments_.push('--url', environment.ARGUS_INPUT_URL);
  if (environment.ARGUS_INPUT_CONFIG) arguments_.push('--config', environment.ARGUS_INPUT_CONFIG);
  if (enabled(environment.ARGUS_INPUT_VERBOSE, false)) arguments_.push('--verbose');
  return arguments_;
}

async function run(): Promise<void> {
  const cli = path.join(path.dirname(fileURLToPath(import.meta.url)), 'cli.js');
  const child = spawn(process.execPath, [cli, ...buildActionArguments(process.env)], {
    stdio: 'inherit',
    env: {
      ...process.env,
      CI: 'true',
      ARGUS_QA: '1',
      DO_NOT_TRACK: '1',
      NEXT_TELEMETRY_DISABLED: '1',
      GATSBY_TELEMETRY_DISABLED: '1',
      NUXT_TELEMETRY_DISABLED: '1',
    },
  });
  const exitCode = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code) => resolve(code ?? 1));
  });
  process.exitCode = exitCode;
}

const invokedFile = process.argv[1] ? path.resolve(process.argv[1]) : '';
if (invokedFile === fileURLToPath(import.meta.url)) await run();
