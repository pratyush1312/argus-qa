import { execaCommand } from 'execa';
import type { CheckContext, CheckResult, Finding, Severity } from '../core/types.js';
import { finding } from '../utils/fingerprint.js';
import { result, skipped } from './helpers.js';

interface NpmAuditVulnerability {
  name?: string;
  severity?: Severity;
  isDirect?: boolean;
  via?: unknown[];
  range?: string;
  fixAvailable?: unknown;
}

interface NpmAuditReport {
  vulnerabilities?: Record<string, NpmAuditVulnerability>;
  metadata?: { vulnerabilities?: Partial<Record<Severity | 'total', number>> };
}

function parseJsonFromOutput(output: string): unknown {
  const first = output.indexOf('{');
  const last = output.lastIndexOf('}');
  if (first === -1 || last <= first) return undefined;
  try {
    return JSON.parse(output.slice(first, last + 1));
  } catch {
    return undefined;
  }
}

export async function supplyChainCheck(context: CheckContext): Promise<CheckResult> {
  const started = new Date();
  if (!context.discovery.manifests.includes('package.json')) {
    return skipped('supply-chain', 'Dependency vulnerability audit', started, 'No supported package manifest was discovered.', false);
  }
  if (!context.config.execution.trustProject) {
    return skipped('supply-chain', 'Dependency vulnerability audit', started, 'Dependency audit requires --trust because package-manager configuration can execute code.', true);
  }
  if (context.config.privacy.mode === 'strict' && !context.config.privacy.allowExternalNetwork) {
    return skipped(
      'supply-chain',
      'Dependency vulnerability audit',
      started,
      'Remote package-registry audit is disabled by strict privacy mode; lockfile and manifest hygiene remain local.',
      false,
    );
  }

  const manager = context.discovery.packageManager ?? 'npm';
  const commands: Record<string, string> = {
    npm: 'npm audit --json --audit-level=low',
    pnpm: 'pnpm audit --json --audit-level=low',
    yarn: 'yarn npm audit --json --severity low',
    bun: 'bun audit --json',
  };
  const command = commands[manager] ?? 'npm audit --json --audit-level=low';
  const commandResult = await execaCommand(command, {
    cwd: context.config.root,
    shell: true,
    reject: false,
    timeout: Math.min(context.config.execution.timeoutMs, 180_000),
    cancelSignal: context.signal,
    env: { CI: 'true', FORCE_COLOR: '0' },
  });
  const parsed = parseJsonFromOutput(`${commandResult.stdout}\n${commandResult.stderr}`) as NpmAuditReport | undefined;
  const findings: Finding[] = [];

  if (parsed?.vulnerabilities) {
    for (const [dependency, vulnerability] of Object.entries(parsed.vulnerabilities)) {
      const severity = vulnerability.severity && ['info', 'low', 'medium', 'high', 'critical'].includes(vulnerability.severity)
        ? vulnerability.severity
        : 'medium';
      findings.push(finding({
        id: `dependency-vulnerability:${dependency}`,
        title: `Vulnerable dependency: ${dependency}`,
        description: `${vulnerability.isDirect ? 'Direct' : 'Transitive'} dependency ${dependency} has a ${severity}-severity advisory in the package registry.`,
        severity,
        category: 'supply-chain',
        confidence: 'high',
        source: `${manager}-audit`,
        ...(vulnerability.range ? { evidence: `Affected range: ${vulnerability.range}` } : {}),
        location: { path: 'package.json', line: 1 },
        remediation: vulnerability.fixAvailable
          ? 'Apply the package manager’s compatible remediation, inspect the lockfile diff, and run the complete regression suite.'
          : 'Review the upstream advisory, remove or replace the dependency, or document a time-bound risk acceptance.',
        standards: ['OWASP ASVS 5.0 V15', 'OWASP SPVS'],
        repairable: Boolean(vulnerability.fixAvailable),
      }));
    }
  } else if (commandResult.exitCode !== 0) {
    return result('supply-chain', 'Dependency vulnerability audit', started, [], {
      status: 'error',
      required: true,
      summary: `The ${manager} audit failed and did not return a recognized JSON report.`,
      stderr: commandResult.stderr.slice(0, 12_000),
    });
  }

  return result('supply-chain', 'Dependency vulnerability audit', started, findings, {
    status: findings.some((item) => ['critical', 'high'].includes(item.severity)) ? 'failed' : 'passed',
    summary: findings.length === 0 ? 'No known vulnerable dependencies were reported.' : `${findings.length} vulnerable dependency entries were reported.`,
    stdout: JSON.stringify(parsed?.metadata ?? {}, null, 2),
  });
}
