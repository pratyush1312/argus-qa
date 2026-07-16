import { readFile, access } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import { z } from 'zod';
import type { ArgusConfig, Profile } from './types.js';

const viewportSchema = z.object({
  name: z.string().min(1),
  width: z.number().int().min(240).max(7680),
  height: z.number().int().min(240).max(7680),
});

const configSchema = z.object({
  version: z.literal(1).default(1),
  profile: z.enum(['smoke', 'balanced', 'god']).default('balanced'),
  qualityGate: z.object({
    failOn: z.enum(['blocker', 'critical', 'high', 'medium', 'low', 'info']).default('high'),
    minimumScore: z.number().min(0).max(100).default(85),
    allowSkippedRequiredChecks: z.boolean().default(false),
  }).prefault({}),
  execution: z.object({
    trustProject: z.boolean().default(false),
    timeoutMs: z.number().int().min(1_000).max(3_600_000).default(900_000),
    concurrency: z.number().int().min(1).max(16).default(3),
  }).prefault({}),
  privacy: z.object({
    mode: z.enum(['strict', 'standard']).default('strict'),
    denyPaths: z.array(z.string()).default([
      '**/.env',
      '**/.env.*',
      '**/secrets/**',
      '**/private-data/**',
      '**/customer-data/**',
      '**/transcripts/**',
      '**/recordings/**',
      '**/uploads/**',
      '**/exports/**',
      '**/backups/**',
      '**/*.pem',
      '**/*.key',
      '**/*.p12',
      '**/*.pfx',
    ]),
    redactEvidence: z.boolean().default(true),
    captureScreenshots: z.boolean().default(false),
    storeArtifacts: z.boolean().default(false),
    allowExternalNetwork: z.boolean().default(false),
    allowedOrigins: z.array(z.url()).default([]),
  }).prefault({}),
  commands: z.record(z.string(), z.string()).default({}),
  web: z.object({
    enabled: z.union([z.boolean(), z.literal('auto')]).default('auto'),
    baseUrl: z.url().default('http://127.0.0.1:3000'),
    startCommand: z.union([z.string(), z.literal('auto'), z.null()]).default('auto'),
    routeLimit: z.number().int().min(1).max(250).default(25),
    browsers: z.array(z.enum(['chromium', 'firefox', 'webkit'])).min(1).default(['chromium']),
    viewports: z.array(viewportSchema).min(1).default([
      { name: 'mobile', width: 375, height: 812 },
      { name: 'desktop', width: 1440, height: 1000 },
    ]),
    accessibilityStandard: z.enum(['wcag2aa', 'wcag21aa', 'wcag22aa']).default('wcag22aa'),
    visualRegression: z.boolean().default(true),
    updateSnapshots: z.boolean().default(false),
    lighthouse: z.object({
      enabled: z.boolean().default(true),
      performance: z.number().min(0).max(100).default(80),
      accessibility: z.number().min(0).max(100).default(100),
      bestPractices: z.number().min(0).max(100).default(90),
      seo: z.number().min(0).max(100).default(85),
    }).prefault({}),
  }).prefault({}),
  api: z.object({
    enabled: z.union([z.boolean(), z.literal('auto')]).default('auto'),
    specification: z.union([z.string(), z.literal('auto')]).default('auto'),
    baseUrl: z.union([z.url(), z.null()]).default(null),
    safeMethodsOnly: z.boolean().default(true),
  }).prefault({}),
  intelligence: z.object({
    enabled: z.union([z.boolean(), z.literal('auto')]).default(false),
    model: z.string().min(1).default('gpt-5.6-sol'),
    reasoningEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('xhigh'),
    maximumFiles: z.number().int().min(1).max(100).default(30),
    maximumScreenshots: z.number().int().min(0).max(12).default(4),
  }).prefault({}),
  repair: z.object({
    enabled: z.boolean().default(false),
    provider: z.literal('openai').default('openai'),
    model: z.string().min(1).default('gpt-5.6-sol'),
    reasoningEffort: z.enum(['low', 'medium', 'high', 'xhigh', 'max']).default('xhigh'),
    maxIterations: z.number().int().min(1).max(10).default(3),
    minimumImprovement: z.number().min(0).max(100).default(1),
    denyPaths: z.array(z.string()).default([
      '.git/**', '.env', '.env.*', '**/*.pem', '**/*.key', '**/secrets/**',
    ]),
  }).prefault({}),
  reporters: z.object({
    directory: z.string().default('.argus/reports'),
    formats: z.array(z.enum(['console', 'html', 'json', 'sarif'])).min(1).default(['console', 'html', 'json', 'sarif']),
  }).prefault({}),
});

export type ConfigInput = z.input<typeof configSchema>;

const profileOverrides: Record<Profile, Partial<ConfigInput>> = {
  smoke: {
    web: {
      enabled: 'auto',
      routeLimit: 5,
      browsers: ['chromium'],
      viewports: [{ name: 'desktop', width: 1280, height: 800 }],
      lighthouse: { enabled: false },
    },
  },
  balanced: {},
  god: {
    web: {
      enabled: 'auto',
      routeLimit: 30,
      browsers: ['chromium', 'firefox', 'webkit'],
      viewports: [
        { name: 'mobile', width: 375, height: 812 },
        { name: 'tablet', width: 768, height: 1024 },
        { name: 'desktop', width: 1440, height: 1000 },
      ],
      lighthouse: {
        enabled: true,
        performance: 85,
        accessibility: 100,
        bestPractices: 95,
        seo: 90,
      },
    },
  },
};

function mergeDeep(base: Record<string, unknown>, override: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...base };
  for (const [key, value] of Object.entries(override)) {
    const prior = merged[key];
    if (isObject(prior) && isObject(value)) merged[key] = mergeDeep(prior, value);
    else if (value !== undefined) merged[key] = value;
  }
  return merged;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function firstExisting(paths: string[]): Promise<string | undefined> {
  for (const candidate of paths) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      // Continue to the next conventional config name.
    }
  }
  return undefined;
}

export interface LoadConfigOptions {
  root: string;
  configPath?: string;
  profile?: Profile;
  trustProject?: boolean;
  baseUrl?: string;
  repair?: boolean;
  intelligence?: boolean;
  updateSnapshots?: boolean;
  privacyMode?: 'strict' | 'standard';
}

export async function loadConfig(options: LoadConfigOptions): Promise<ArgusConfig> {
  const root = path.resolve(options.root);
  const explicit = options.configPath ? path.resolve(root, options.configPath) : undefined;
  const configPath = explicit ?? await firstExisting([
    path.join(root, 'argus.config.yaml'),
    path.join(root, 'argus.config.yml'),
    path.join(root, '.argus.yaml'),
  ]);

  let raw: Record<string, unknown> = {};
  if (configPath) {
    const parsed: unknown = YAML.parse(await readFile(configPath, 'utf8'));
    if (!isObject(parsed)) throw new Error(`Argus config must be a YAML object: ${configPath}`);
    raw = parsed;
  }

  const rawProfile = typeof raw.profile === 'string' ? raw.profile : undefined;
  const requestedProfile: Profile = options.profile
    ?? (rawProfile && ['smoke', 'balanced', 'god'].includes(rawProfile) ? rawProfile as Profile : 'balanced');
  const withProfile = mergeDeep(profileOverrides[requestedProfile], raw);
  const cliOverride: Record<string, unknown> = { profile: requestedProfile };
  if (options.trustProject !== undefined) cliOverride.execution = { trustProject: options.trustProject };
  if (options.baseUrl !== undefined) cliOverride.web = { baseUrl: options.baseUrl, enabled: true };
  if (options.repair !== undefined) cliOverride.repair = { enabled: options.repair };
  if (options.intelligence !== undefined) cliOverride.intelligence = { enabled: options.intelligence };
  if (options.privacyMode !== undefined) cliOverride.privacy = { mode: options.privacyMode };
  if (options.updateSnapshots !== undefined) {
    cliOverride.web = mergeDeep((cliOverride.web as Record<string, unknown> | undefined) ?? {}, { updateSnapshots: options.updateSnapshots });
  }

  const parsed = configSchema.parse(mergeDeep(withProfile, cliOverride));
  if (parsed.privacy.mode === 'strict' && parsed.intelligence.enabled === true) {
    throw new Error('Strict privacy mode cannot enable external AI review. Use the zero-key deterministic scan or explicitly select privacy.mode: standard.');
  }
  if (parsed.privacy.mode === 'strict') {
    parsed.intelligence.enabled = false;
    parsed.web.visualRegression = false;
    parsed.web.updateSnapshots = false;
    parsed.web.lighthouse.enabled = false;
  }
  return { ...parsed, root };
}

export function redactConfig(config: ArgusConfig): Omit<ArgusConfig, 'root'> {
  const safe = { ...config };
  delete (safe as Partial<ArgusConfig>).root;
  return safe;
}
