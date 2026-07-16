#!/usr/bin/env node
import { access, copyFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import chalk from 'chalk';
import { execa } from 'execa';
import { loadConfig } from './core/config.js';
import { scanProject } from './core/engine.js';
import { runRepairLoop } from './repair/loop.js';
import { writeReports } from './reporters/index.js';
import type { Profile } from './core/types.js';

const VERSION = '0.2.0';
const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

interface CliOptions {
  root: string;
  configPath?: string;
  profile?: Profile;
  trustProject?: boolean;
  baseUrl?: string;
  intelligence?: boolean;
  privacyMode?: 'strict' | 'standard';
  updateSnapshots?: boolean;
  verbose: boolean;
  force: boolean;
}

function usage(): string {
  return `
${chalk.bold('Argus QA')} ${chalk.gray(`v${VERSION}`)} — nothing escapes

Usage:
  argus init [--root PATH] [--force]
  argus scan [--profile smoke|balanced|god] [--trust] [--url URL] [--local-only]
  argus repair [--profile god] [--trust] [--url URL] [--ai]
  argus baseline [--profile god] [--trust] [--url URL]
  argus doctor [--root PATH]

Options:
  --root PATH        Project root (default: current directory)
  --config PATH      Explicit YAML configuration
  --profile NAME     smoke, balanced, or god
  --trust            Permit execution of project-owned scripts
  --url URL          Web application base URL
  --local-only       Enforce zero-key strict privacy mode (the default)
  --privacy MODE     strict (local-only) or standard
  --ai               Optional: upload selected evidence for semantic review; requires standard privacy
  --verbose          Print execution progress
  --force            Allow init to replace an existing configuration
  --version          Print version
  --help             Print this help

Safety:
  Scans default to strict local-only mode and do not require an OpenAI API key.
  Project scripts can execute arbitrary code. Argus runs them only with --trust or
  execution.trustProject: true. Model review is separately opt-in with --ai and
  cannot run in strict privacy mode.
`;
}

function parseArguments(arguments_: string[]): { command: string; options: CliOptions } {
  let command = 'scan';
  const options: CliOptions = { root: process.cwd(), verbose: false, force: false };
  const queue = [...arguments_];
  if (queue[0] && !queue[0].startsWith('-')) command = queue.shift() ?? 'scan';
  while (queue.length > 0) {
    const argument = queue.shift();
    if (argument === '--root') options.root = path.resolve(queue.shift() ?? '');
    else if (argument === '--config') options.configPath = queue.shift() ?? '';
    else if (argument === '--profile') {
      const profile = queue.shift();
      if (!profile || !['smoke', 'balanced', 'god'].includes(profile)) throw new Error('--profile must be smoke, balanced, or god.');
      options.profile = profile as Profile;
    } else if (argument === '--trust') options.trustProject = true;
    else if (argument === '--url') options.baseUrl = queue.shift() ?? '';
    else if (argument === '--ai') options.intelligence = true;
    else if (argument === '--local-only') {
      options.privacyMode = 'strict';
      options.intelligence = false;
    } else if (argument === '--privacy') {
      const mode = queue.shift();
      if (!mode || !['strict', 'standard'].includes(mode)) throw new Error('--privacy must be strict or standard.');
      options.privacyMode = mode as 'strict' | 'standard';
    }
    else if (argument === '--verbose') options.verbose = true;
    else if (argument === '--force') options.force = true;
    else if (argument === '--help' || argument === '-h') command = 'help';
    else if (argument === '--version' || argument === '-v') command = 'version';
    else throw new Error(`Unknown option: ${argument}`);
  }
  return { command, options };
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function initialize(options: CliOptions): Promise<void> {
  await mkdir(options.root, { recursive: true });
  const destination = path.join(options.root, 'argus.config.yaml');
  if (await exists(destination) && !options.force) throw new Error(`${destination} already exists. Use --force to replace it.`);
  await copyFile(path.join(packageRoot, 'argus.config.example.yaml'), destination);
  process.stdout.write(`${chalk.green('✓')} Created ${destination}\n`);
  process.stdout.write(`Next: review trustProject and web.baseUrl, then run ${chalk.cyan('argus scan --profile god --trust')}\n`);
}

async function commandAvailable(command: string, arguments_: string[] = ['--version']): Promise<string> {
  const result = await execa(command, arguments_, { reject: false });
  return result.exitCode === 0 ? result.stdout.split('\n')[0] ?? 'available' : 'not available';
}

async function doctor(options: CliOptions): Promise<void> {
  const config = await loadConfig({ root: options.root, ...(options.configPath ? { configPath: options.configPath } : {}) });
  const diagnostics = await Promise.all([
    commandAvailable('node'),
    commandAvailable('git'),
    commandAvailable('npm').catch(() => 'not available'),
  ]).catch(() => []);
  const rows: Array<[string, string]> = [
    ['Node.js', diagnostics[0] || process.version],
    ['Git', diagnostics[1] || 'not available'],
    ['Privacy mode', config.privacy.mode],
    ['OpenAI', process.env.OPENAI_API_KEY ? 'optional key configured' : 'not needed for local QA'],
    ['Project trust', config.execution.trustProject ? 'enabled' : 'disabled'],
    ['Web URL', config.web.baseUrl],
    ['Profile', config.profile],
  ];
  process.stdout.write(`${chalk.bold('Argus doctor')}\n`);
  for (const [label, value] of rows) process.stdout.write(`${label.padEnd(18)} ${value}\n`);
}

async function execute(command: string, options: CliOptions): Promise<void> {
  const repair = command === 'repair';
  const baseline = command === 'baseline';
  const config = await loadConfig({
    root: options.root,
    ...(options.configPath ? { configPath: options.configPath } : {}),
    ...(options.profile ? { profile: options.profile } : {}),
    ...(options.trustProject !== undefined ? { trustProject: options.trustProject } : {}),
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
    ...(options.intelligence !== undefined ? { intelligence: options.intelligence } : {}),
    ...(options.privacyMode !== undefined ? { privacyMode: options.privacyMode } : {}),
    repair,
    updateSnapshots: baseline,
  });
  if (repair && !config.execution.trustProject) throw new Error('Repair requires --trust because it applies and verifies source changes.');
  if (repair && config.privacy.mode === 'strict') throw new Error('AI repair is optional and unavailable in strict local-only mode. Use scan for zero-key QA.');
  const log = options.verbose ? (message: string): void => { process.stderr.write(`${chalk.gray('argus')} ${message}\n`); } : (): void => undefined;
  let report = await scanProject(config, { log });
  if (repair) {
    const artifactDirectory = path.resolve(config.root, '.argus', 'repairs', report.runId);
    const repaired = await runRepairLoop(
      config,
      report,
      artifactDirectory,
      () => scanProject(config, { log, includeSemanticReview: false }),
      log,
    );
    report = repaired.report;
  }
  const artifacts = await writeReports(report, config);
  if (artifacts.html) process.stdout.write(`${chalk.gray('HTML report:')} ${artifacts.html}\n`);
  if (artifacts.sarif) process.stdout.write(`${chalk.gray('SARIF report:')} ${artifacts.sarif}\n`);
  process.exitCode = report.summary.passed ? 0 : 1;
}

async function main(): Promise<void> {
  try {
    const { command, options } = parseArguments(process.argv.slice(2));
    if (command === 'help') process.stdout.write(usage());
    else if (command === 'version') process.stdout.write(`${VERSION}\n`);
    else if (command === 'init') await initialize(options);
    else if (command === 'doctor') await doctor(options);
    else if (['scan', 'repair', 'baseline'].includes(command)) await execute(command, options);
    else throw new Error(`Unknown command: ${command}\n${usage()}`);
  } catch (error) {
    process.stderr.write(`${chalk.red.bold('Argus error:')} ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 2;
  }
}

await main();
