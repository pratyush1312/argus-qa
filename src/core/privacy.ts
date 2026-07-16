import type { ArgusConfig, CheckResult, Finding } from './types.js';

const credentialPatterns = [
  /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g,
  /\bgh[opusr]_[A-Za-z0-9_]{20,255}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{10,200}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*\b/gi,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
];

export function stripUrlSecrets(value: string): string {
  return value.replace(/https?:\/\/[^\s"'<>]+/gi, (candidate) => {
    try {
      const url = new URL(candidate);
      url.username = '';
      url.password = '';
      url.search = '';
      url.hash = '';
      return url.href;
    } catch {
      return '[redacted-url]';
    }
  });
}

export function redactSensitiveText(value: string): string {
  let redacted = stripUrlSecrets(value);
  for (const pattern of credentialPatterns) redacted = redacted.replace(pattern, '[redacted]');
  return redacted;
}

function protectFinding(item: Finding): Finding {
  return {
    ...item,
    id: redactSensitiveText(item.id),
    description: redactSensitiveText(item.description),
    ...(item.evidence ? { evidence: '[redacted by strict privacy mode]' } : {}),
    ...(item.metadata ? {
      metadata: Object.fromEntries(Object.entries(item.metadata)
        .filter(([, value]) => typeof value === 'number' || typeof value === 'boolean')),
    } : {}),
  };
}

export function protectDiscovery<T extends { root: string; commands: Record<string, string>; webStartCommand?: string }>(discovery: T, config: ArgusConfig): T {
  if (config.privacy.mode !== 'strict') return discovery;
  const protectedDiscovery = {
    ...discovery,
    root: '.',
    commands: Object.fromEntries(Object.keys(discovery.commands).map((name) => [name, '[configured command]'])),
  };
  delete protectedDiscovery.webStartCommand;
  return protectedDiscovery;
}

export function protectCheckResults(checks: CheckResult[], config: ArgusConfig): CheckResult[] {
  if (config.privacy.mode !== 'strict') return checks;
  return checks.map((check) => ({
    ...check,
    findings: check.findings.map(protectFinding),
    ...(check.summary ? { summary: redactSensitiveText(check.summary) } : {}),
    command: undefined,
    stdout: undefined,
    stderr: undefined,
    artifacts: config.privacy.storeArtifacts ? check.artifacts : [],
  }));
}

export function privacyIgnoreGlobs(config: ArgusConfig): string[] {
  return config.privacy.mode === 'strict' ? config.privacy.denyPaths : [];
}
