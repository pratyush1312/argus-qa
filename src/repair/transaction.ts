import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execa } from 'execa';
import { minimatch } from 'minimatch';
import type { ArgusConfig, RepairProposal } from '../core/types.js';

export interface AppliedPatch {
  patch: string;
  artifact: string;
  files: string[];
}

function patchPaths(patch: string): string[] {
  const paths: string[] = [];
  for (const line of patch.split(/\r?\n/)) {
    const match = /^\+\+\+\s+(?:b\/)?(.+?)(?:\t.*)?$/.exec(line);
    if (!match?.[1] || match[1] === '/dev/null') continue;
    paths.push(match[1]);
  }
  return [...new Set(paths)];
}

function validatePath(root: string, relative: string, denyPaths: string[]): void {
  if (path.isAbsolute(relative) || relative.split(/[\\/]/).includes('..')) {
    throw new Error(`Repair patch attempts to escape the repository: ${relative}`);
  }
  const absolute = path.resolve(root, relative);
  if (!absolute.startsWith(`${path.resolve(root)}${path.sep}`)) {
    throw new Error(`Repair patch targets a path outside the repository: ${relative}`);
  }
  if (denyPaths.some((pattern) => minimatch(relative, pattern, { dot: true, nocase: false }))) {
    throw new Error(`Repair patch targets protected path: ${relative}`);
  }
}

async function git(root: string, arguments_: string[], input?: string): Promise<{ exitCode: number; stdout: string; stderr: string }> {
  const result = await execa('git', arguments_, {
    cwd: root,
    ...(input !== undefined ? { input } : {}),
    reject: false,
    env: { GIT_CONFIG_NOSYSTEM: '1' },
  });
  return { exitCode: result.exitCode ?? 1, stdout: result.stdout, stderr: result.stderr };
}

export async function assertRepairableRepository(root: string): Promise<void> {
  const result = await git(root, ['rev-parse', '--is-inside-work-tree']);
  if (result.exitCode !== 0 || result.stdout.trim() !== 'true') {
    throw new Error('Transactional repair requires the target project to be a Git working tree.');
  }
}

export async function applyProposal(
  config: ArgusConfig,
  proposal: RepairProposal,
  artifactDirectory: string,
  iteration: number,
): Promise<AppliedPatch> {
  if (!proposal.patch.trim()) throw new Error(`The model did not produce a safe patch: ${proposal.summary}`);
  if (proposal.patch.length > 1_500_000) throw new Error('Repair patch exceeds the 1.5 MB safety limit.');
  const files = patchPaths(proposal.patch);
  if (files.length === 0) throw new Error('Repair output is not a recognizable unified diff.');
  for (const file of files) validatePath(config.root, file, config.repair.denyPaths);

  const check = await git(config.root, ['apply', '--check', '--recount', '--whitespace=error-all', '-'], proposal.patch);
  if (check.exitCode !== 0) throw new Error(`Repair patch failed validation: ${check.stderr || check.stdout}`);
  const applied = await git(config.root, ['apply', '--recount', '--whitespace=fix', '-'], proposal.patch);
  if (applied.exitCode !== 0) throw new Error(`Repair patch could not be applied: ${applied.stderr || applied.stdout}`);

  await mkdir(artifactDirectory, { recursive: true });
  const artifact = path.join(artifactDirectory, `repair-${iteration}.patch`);
  await writeFile(artifact, proposal.patch);
  return { patch: proposal.patch, artifact, files };
}

export async function rollbackPatch(root: string, patch: string): Promise<void> {
  const reversed = await git(root, ['apply', '--reverse', '--recount', '-'], patch);
  if (reversed.exitCode !== 0) {
    throw new Error(`Automatic rollback failed. Patch must be reversed manually: ${reversed.stderr || reversed.stdout}`);
  }
}
