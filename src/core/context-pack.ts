import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import type { CheckResult, Finding, StackDiscovery } from './types.js';

const riskTerms = /(^|\/)(auth|security|middleware|routes?|controllers?|handlers?|api|agents?|tools?|mcp|payments?|admin|permissions?|policies?|schemas?|database|models?)(\.|\/|$)/i;
const generated = /(^|\/)(dist|build|coverage|generated|vendor|node_modules|\.next|\.nuxt)(\/|$)/;

async function boundedRead(root: string, relative: string, maximum = 32_000): Promise<string | undefined> {
  try {
    const absolute = path.resolve(root, relative);
    if (!absolute.startsWith(`${path.resolve(root)}${path.sep}`) && absolute !== path.resolve(root)) return undefined;
    const info = await stat(absolute);
    if (!info.isFile() || info.size > 2_000_000) return undefined;
    const content = await readFile(absolute, 'utf8');
    return content.length > maximum ? `${content.slice(0, maximum)}\n…[truncated]` : content;
  } catch {
    return undefined;
  }
}

export interface ContextPack {
  text: string;
  files: string[];
  screenshots: string[];
}

export async function buildContextPack(options: {
  root: string;
  discovery: StackDiscovery;
  findings: Finding[];
  checks?: CheckResult[];
  maximumFiles: number;
  maximumScreenshots: number;
}): Promise<ContextPack> {
  const locationFiles = options.findings
    .map((item) => item.location?.path)
    .filter((item): item is string => Boolean(item));
  const candidates = [...new Set([
    ...locationFiles,
    ...options.discovery.manifests,
    ...options.discovery.sourceFiles.filter((file) => riskTerms.test(file)),
    ...options.discovery.testFiles,
    ...options.discovery.sourceFiles,
  ])].filter((file) => !generated.test(file));

  const selected: string[] = [];
  const sections: string[] = [];
  let totalCharacters = 0;
  for (const relative of candidates) {
    if (selected.length >= options.maximumFiles || totalCharacters >= 240_000) break;
    const content = await boundedRead(options.root, relative);
    if (content === undefined) continue;
    selected.push(relative);
    totalCharacters += content.length;
    sections.push(`\n<file path="${relative}">\n${content}\n</file>`);
  }

  const checkEvidence = (options.checks ?? [])
    .filter((check) => check.status !== 'passed')
    .map((check) => ({
      id: check.id,
      status: check.status,
      summary: check.summary,
      command: check.command,
      stderr: check.stderr?.slice(0, 8_000),
      stdout: check.stdout?.slice(0, 8_000),
    }));

  const report = {
    stack: {
      languages: options.discovery.languages,
      frameworks: options.discovery.frameworks,
      commands: options.discovery.commands,
    },
    findings: options.findings.map((item) => ({
      id: item.id,
      title: item.title,
      severity: item.severity,
      category: item.category,
      description: item.description,
      evidence: item.evidence?.slice(0, 3_000),
      location: item.location,
      remediation: item.remediation,
    })),
    failedChecks: checkEvidence,
  };

  const screenshots = [...new Set((options.checks ?? [])
    .flatMap((check) => check.artifacts ?? [])
    .filter((artifact) => artifact.toLowerCase().endsWith('.png')))]
    .slice(0, options.maximumScreenshots);

  return {
    text: `<qa_evidence>\n${JSON.stringify(report, null, 2)}\n</qa_evidence>\n<repository_files>${sections.join('')}\n</repository_files>`,
    files: selected,
    screenshots,
  };
}
