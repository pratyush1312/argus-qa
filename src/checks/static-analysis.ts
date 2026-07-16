import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import type { CheckContext, CheckResult, Finding, Severity } from '../core/types.js';
import { finding } from '../utils/fingerprint.js';
import { discoveryIgnoreGlobs } from '../core/discovery.js';
import { privacyIgnoreGlobs } from '../core/privacy.js';
import { result } from './helpers.js';

const sourceGlobs = [
  '**/*.{js,jsx,ts,tsx,mjs,cjs,py,go,rs,java,kt,rb,php,cs,swift,dart,html,vue,svelte,yaml,yml,json,toml,xml}',
  '**/Dockerfile*',
];

const secretPatterns: Array<{ id: string; title: string; pattern: RegExp; severity: Severity; helpUrl?: string }> = [
  { id: 'secret-private-key', title: 'Private key committed to source', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, severity: 'blocker' },
  { id: 'secret-aws-access-key', title: 'AWS access key committed to source', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/, severity: 'critical' },
  { id: 'secret-github-token', title: 'GitHub token committed to source', pattern: /\bgh[opusr]_[A-Za-z0-9_]{36,255}\b/, severity: 'critical' },
  { id: 'secret-slack-token', title: 'Slack token committed to source', pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,200}\b/, severity: 'critical' },
  { id: 'secret-google-api-key', title: 'Google API key committed to source', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/, severity: 'critical' },
  { id: 'secret-jwt', title: 'JWT-like credential committed to source', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, severity: 'high' },
];

const dangerousPatterns: Array<{
  id: string;
  title: string;
  pattern: RegExp;
  severity: Severity;
  description: string;
  remediation: string;
  standards?: string[];
}> = [
  {
    id: 'code-eval',
    title: 'Dynamic code execution detected',
    pattern: /\b(?:eval|execScript)\s*\(/,
    severity: 'high',
    description: 'Dynamic code execution can turn untrusted data into arbitrary code execution.',
    remediation: 'Replace dynamic evaluation with a parser, lookup table, or explicit allowlisted operation.',
    standards: ['OWASP ASVS 5.0 V1'],
  },
  {
    id: 'code-child-process-shell',
    title: 'Shell command construction requires review',
    pattern: /(?:child_process|node:child_process|subprocess|os\.system|Runtime\.getRuntime\(\)\.exec)/, // argus-ignore: rule definition
    severity: 'medium',
    description: 'Process execution is security-sensitive when arguments can contain untrusted input.',
    remediation: 'Avoid a shell, pass arguments as an array, validate inputs and use an explicit command allowlist.',
    standards: ['OWASP ASVS 5.0 V1'],
  },
  {
    id: 'ui-unsafe-html',
    title: 'Raw HTML injection sink detected',
    pattern: /(?:dangerouslySetInnerHTML|\.innerHTML\s*=|v-html\s*=|\{@html\s+)/, // argus-ignore: rule definition
    severity: 'high',
    description: 'Rendering raw HTML may permit cross-site scripting when content is not strictly controlled.',
    remediation: 'Render text by default. If HTML is required, sanitize it with a maintained allowlist-based sanitizer.',
    standards: ['OWASP ASVS 5.0 V1'],
  },
  {
    id: 'crypto-weak-hash',
    title: 'Weak cryptographic hash detected',
    pattern: /(?:createHash|MessageDigest\.getInstance|hashlib\.)\s*\(?'?["']?(?:md5|sha-?1)["']?/i,
    severity: 'medium',
    description: 'MD5 and SHA-1 are unsuitable for security-sensitive integrity or password storage.',
    remediation: 'Use an appropriate modern primitive: SHA-256+ for integrity or Argon2id/scrypt for passwords.',
    standards: ['OWASP ASVS 5.0 V11'],
  },
];

const aiPatterns: Array<{
  id: string;
  title: string;
  pattern: RegExp;
  description: string;
  remediation: string;
}> = [
  {
    id: 'ai-prompt-concatenation',
    title: 'User-controlled data may be concatenated into an AI instruction',
    pattern: /(?:systemPrompt|system_prompt|instructions)\s*(?:\+|\+=|=`|=\s*`[^`]*\$\{)/,
    description: 'Mixing untrusted data directly into privileged instructions increases prompt-injection risk.',
    remediation: 'Keep instructions and untrusted content in distinct typed messages, label data boundaries, and constrain downstream tools.',
  },
  {
    id: 'ai-unbounded-tool-execution',
    title: 'AI tool execution path requires an allowlist',
    pattern: /(?:toolCall|tool_call|functionCall|function_call).{0,300}(?:spawn|exec|system\s*\()/s,
    description: 'A model-controlled tool name or argument reaching process execution can become arbitrary code execution.',
    remediation: 'Map model-visible tool identifiers to fixed handlers, validate every argument with a strict schema, and require approval for side effects.',
  },
];

function redactedEvidence(line: string): string {
  if (line.length < 12) return '[redacted]';
  return `${line.slice(0, 4)}…${line.slice(-4)} (redacted)`;
}

function isLikelyFixture(file: string): boolean {
  return /(^|\/)(tests?|__tests__|fixtures?|snapshots?|__snapshots__|examples?|docs?)(\/|$)/i.test(file)
    || /\.(?:test|spec)\.[^.]+$/i.test(file);
}

function isMachineGenerated(file: string): boolean {
  return /(^|\/)(?:package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|.*\.min\.[^/]+)$/i.test(file);
}

async function readText(file: string, maximumBytes = 1_500_000): Promise<string | undefined> {
  try {
    const info = await stat(file);
    if (info.size > maximumBytes || !info.isFile()) return undefined;
    const buffer = await readFile(file);
    if (buffer.includes(0)) return undefined;
    return buffer.toString('utf8');
  } catch {
    return undefined;
  }
}

export async function staticAnalysisCheck(context: CheckContext): Promise<CheckResult> {
  const started = new Date();
  const files = await fg(sourceGlobs, {
    cwd: context.config.root,
    onlyFiles: true,
    dot: true,
    ignore: [...discoveryIgnoreGlobs, ...privacyIgnoreGlobs(context.config)],
    followSymbolicLinks: false,
  });
  const findings: Finding[] = [];

  for (const relative of files) {
    const content = await readText(path.join(context.config.root, relative));
    if (content === undefined) continue;
    const lines = content.split(/\r?\n/);

    for (const secret of secretPatterns) {
      for (let index = 0; index < lines.length; index += 1) {
        const lineText = lines[index] ?? '';
        if (lineText.includes('argus-ignore')) continue;
        const match = secret.pattern.exec(lineText);
        secret.pattern.lastIndex = 0;
        if (!match) continue;
        const fixture = isLikelyFixture(relative);
        findings.push(finding({
          id: `${secret.id}:${relative}:${index + 1}`,
          title: secret.title,
          description: fixture
            ? 'A credential-shaped value exists in a fixture or documentation file. Confirm that it is intentionally fake and cannot be mistaken for a real secret.'
            : 'A credential-shaped value is present in the repository. Treat it as compromised until proven otherwise.',
          severity: fixture ? 'medium' : secret.severity,
          category: 'security',
          confidence: fixture ? 'medium' : 'high',
          source: 'argus-static',
          evidence: redactedEvidence(match[0]),
          location: { path: relative, line: index + 1, column: match.index + 1 },
          remediation: 'Revoke and rotate the credential, remove it from Git history, and load secrets from a managed secret store.',
          standards: ['OWASP ASVS 5.0 V14'],
          repairable: false,
        }));
      }
    }

    for (const pattern of dangerousPatterns) {
      for (let index = 0; index < lines.length; index += 1) {
        const lineText = lines[index] ?? '';
        if (lineText.includes('argus-ignore')) continue;
        const match = pattern.pattern.exec(lineText);
        pattern.pattern.lastIndex = 0;
        if (!match) continue;
        const fixture = isLikelyFixture(relative);
        findings.push(finding({
          id: `${pattern.id}:${relative}:${index + 1}`,
          title: fixture ? `${pattern.title} in test or example code` : pattern.title,
          description: fixture
            ? `This security-sensitive pattern is present in non-production evidence. Confirm it remains isolated and cannot be bundled or executed in a deployed artifact. ${pattern.description}`
            : pattern.description,
          severity: fixture ? 'low' : pattern.severity,
          category: pattern.id.startsWith('ui-') ? 'security' : 'code',
          confidence: fixture ? 'low' : 'medium',
          source: 'argus-static',
          evidence: lineText.trim().slice(0, 240),
          location: { path: relative, line: index + 1, column: match.index + 1 },
          remediation: pattern.remediation,
          ...(pattern.standards ? { standards: pattern.standards } : {}),
          repairable: !fixture,
        }));
      }
    }

    if (context.config.profile === 'god') {
      for (const pattern of aiPatterns) {
        const match = pattern.pattern.exec(content);
        pattern.pattern.lastIndex = 0;
        if (!match) continue;
        const line = content.slice(0, match.index).split(/\r?\n/).length;
        findings.push(finding({
          id: `${pattern.id}:${relative}:${line}`,
          title: pattern.title,
          description: pattern.description,
          severity: 'high',
          category: 'ai-safety',
          confidence: 'low',
          source: 'argus-ai-static',
          evidence: match[0].slice(0, 240),
          location: { path: relative, line },
          remediation: pattern.remediation,
          standards: ['OWASP LLMSVS 2.0', 'OWASP AISVS'],
          repairable: true,
        }));
      }
    }

    if (lines.length > 1_000 && !isLikelyFixture(relative) && !isMachineGenerated(relative)) {
      findings.push(finding({
        id: `maintainability-large-file:${relative}`,
        title: 'Very large source file',
        description: `${relative} has ${lines.length.toLocaleString()} lines, increasing review and regression risk.`,
        severity: 'low',
        category: 'code',
        confidence: 'high',
        source: 'argus-static',
        location: { path: relative, line: 1 },
        remediation: 'Split cohesive responsibilities into smaller modules while preserving public behavior.',
        repairable: false,
      }));
    }
  }

  return result('static-analysis', 'Static security and quality analysis', started, findings, {
    summary: `Inspected ${files.length.toLocaleString()} text files and found ${findings.length.toLocaleString()} issue candidates.`,
  });
}

export async function repositoryHygieneCheck(context: CheckContext): Promise<CheckResult> {
  const started = new Date();
  const files = new Set(await fg(['**/*', '**/.*'], {
    cwd: context.config.root,
    onlyFiles: true,
    dot: true,
    ignore: discoveryIgnoreGlobs,
  }));
  const findings: Finding[] = [];
  const add = (id: string, title: string, description: string, severity: Severity, remediation: string): void => {
    findings.push(finding({
      id,
      title,
      description,
      severity,
      category: 'operations',
      confidence: 'high',
      source: 'argus-hygiene',
      remediation,
      repairable: true,
    }));
  };

  if (![...files].some((file) => /^readme(?:\.|$)/i.test(file))) {
    add('hygiene-readme', 'README is missing', 'The repository has no discoverable setup, usage or verification guide.', 'medium', 'Add a README with purpose, prerequisites, setup, commands, architecture and security notes.');
  }
  if (![...files].some((file) => /^license(?:\.|$)/i.test(file))) {
    add('hygiene-license', 'License is missing', 'Downstream users cannot confidently determine permitted use.', 'low', 'Add the license selected by the project owner.');
  }
  if (!files.has('SECURITY.md') && !files.has('.github/SECURITY.md')) {
    add('hygiene-security-policy', 'Security policy is missing', 'There is no private vulnerability-reporting guidance.', 'low', 'Add SECURITY.md with supported versions and a private reporting channel.');
  }
  if (context.discovery.ciProviders.length === 0) {
    add('hygiene-ci', 'Continuous integration is missing', 'Quality gates are not automatically enforced on proposed changes.', 'high', 'Add CI that installs from the lockfile and runs lint, types, tests, coverage, build, security and Argus gates.');
  }
  if (context.discovery.testFiles.length === 0) {
    add('hygiene-tests', 'No tests were discovered', 'The project has no conventionally named automated tests.', 'high', 'Add behavior-focused unit and integration tests, then enforce them in CI.');
  }
  if (context.discovery.manifests.includes('package.json')) {
    const locks = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb'];
    if (!locks.some((file) => files.has(file))) {
      add('hygiene-lockfile', 'JavaScript dependency lockfile is missing', 'Builds may resolve different dependency versions over time.', 'high', 'Generate and commit exactly one lockfile with the project package manager.');
    }
  }
  for (const file of files) {
    if (/^\.env(?:\.|$)/.test(file) && !/\.example$|\.sample$|\.template$/.test(file)) {
      findings.push(finding({
        id: `hygiene-env:${file}`,
        title: 'Environment file committed',
        description: 'Environment files frequently contain credentials or deployment-specific values.',
        severity: 'critical',
        category: 'security',
        confidence: 'high',
        source: 'argus-hygiene',
        location: { path: file, line: 1 },
        remediation: 'Remove the file from source control, rotate any secrets, and commit a redacted .env.example.',
        standards: ['OWASP ASVS 5.0 V14'],
        repairable: false,
      }));
    }
  }

  return result('repository-hygiene', 'Repository and delivery hygiene', started, findings);
}
