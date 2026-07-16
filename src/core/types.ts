export const SEVERITIES = ['blocker', 'critical', 'high', 'medium', 'low', 'info'] as const;
export type Severity = (typeof SEVERITIES)[number];

export const CATEGORIES = [
  'code',
  'tests',
  'security',
  'supply-chain',
  'ui',
  'ux',
  'accessibility',
  'performance',
  'api',
  'ai-safety',
  'operations',
] as const;
export type Category = (typeof CATEGORIES)[number];
export type Confidence = 'high' | 'medium' | 'low';
export type CheckStatus = 'passed' | 'failed' | 'skipped' | 'error';
export type Profile = 'smoke' | 'balanced' | 'god';
export type PrivacyMode = 'strict' | 'standard';

export interface SourceLocation {
  path: string;
  line?: number;
  column?: number;
  endLine?: number;
}

export interface Finding {
  id: string;
  fingerprint: string;
  title: string;
  description: string;
  severity: Severity;
  category: Category;
  confidence: Confidence;
  source: string;
  evidence?: string;
  location?: SourceLocation;
  remediation?: string;
  standards?: string[];
  helpUrl?: string;
  repairable?: boolean;
  metadata?: Record<string, unknown>;
}

export interface CheckResult {
  id: string;
  name: string;
  status: CheckStatus;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  findings: Finding[];
  summary?: string;
  command?: string;
  stdout?: string;
  stderr?: string;
  artifacts?: string[];
  required: boolean;
}

export interface StackDiscovery {
  root: string;
  languages: string[];
  frameworks: string[];
  packageManager?: 'npm' | 'pnpm' | 'yarn' | 'bun';
  commands: Record<string, string>;
  hasWebApp: boolean;
  webStartCommand?: string;
  webBaseUrl?: string;
  apiSpecifications: string[];
  testFiles: string[];
  sourceFiles: string[];
  manifests: string[];
  ciProviders: string[];
}

export interface QualityGate {
  failOn: Severity;
  minimumScore: number;
  allowSkippedRequiredChecks: boolean;
}

export interface ViewportConfig {
  name: string;
  width: number;
  height: number;
}

export interface LighthouseThresholds {
  enabled: boolean;
  performance: number;
  accessibility: number;
  bestPractices: number;
  seo: number;
}

export interface ArgusConfig {
  version: 1;
  root: string;
  profile: Profile;
  qualityGate: QualityGate;
  execution: {
    trustProject: boolean;
    timeoutMs: number;
    concurrency: number;
  };
  privacy: {
    mode: PrivacyMode;
    denyPaths: string[];
    redactEvidence: boolean;
    captureScreenshots: boolean;
    storeArtifacts: boolean;
    allowExternalNetwork: boolean;
    allowedOrigins: string[];
  };
  commands: Record<string, string | 'auto' | 'off'>;
  web: {
    enabled: boolean | 'auto';
    baseUrl: string;
    startCommand: string | 'auto' | null;
    routeLimit: number;
    browsers: Array<'chromium' | 'firefox' | 'webkit'>;
    viewports: ViewportConfig[];
    accessibilityStandard: 'wcag2aa' | 'wcag21aa' | 'wcag22aa';
    visualRegression: boolean;
    updateSnapshots: boolean;
    lighthouse: LighthouseThresholds;
  };
  api: {
    enabled: boolean | 'auto';
    specification: string | 'auto';
    baseUrl: string | null;
    safeMethodsOnly: boolean;
  };
  intelligence: {
    enabled: boolean | 'auto';
    model: string;
    reasoningEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    maximumFiles: number;
    maximumScreenshots: number;
  };
  repair: {
    enabled: boolean;
    provider: 'openai';
    model: string;
    reasoningEffort: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
    maxIterations: number;
    minimumImprovement: number;
    denyPaths: string[];
  };
  reporters: {
    directory: string;
    formats: Array<'console' | 'html' | 'json' | 'sarif'>;
  };
}

export interface RunSummary {
  score: number;
  passed: boolean;
  checks: Record<CheckStatus, number>;
  severities: Record<Severity, number>;
  categories: Partial<Record<Category, number>>;
  repairableFindings: number;
}

export interface RunReport {
  schemaVersion: '1.0';
  runId: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  root: string;
  profile: Profile;
  discovery: StackDiscovery;
  config: Omit<ArgusConfig, 'root'>;
  checks: CheckResult[];
  findings: Finding[];
  summary: RunSummary;
  repair?: RepairLedger;
}

export interface RepairProposal {
  summary: string;
  patch: string;
  targetFindingIds: string[];
  verification: string[];
}

export interface RepairAttempt {
  iteration: number;
  startedAt: string;
  finishedAt: string;
  targetFindingIds: string[];
  summary: string;
  status: 'accepted' | 'rejected' | 'error';
  beforeScore: number;
  afterScore?: number;
  reason: string;
  patchArtifact?: string;
}

export interface RepairLedger {
  provider: string;
  model: string;
  attempts: RepairAttempt[];
}

export interface CheckContext {
  config: ArgusConfig;
  discovery: StackDiscovery;
  artifactsDirectory: string;
  signal?: AbortSignal;
  log: (message: string) => void;
}

export type Check = (context: CheckContext) => Promise<CheckResult>;
