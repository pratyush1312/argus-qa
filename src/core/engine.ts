import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { discoverStack } from './discovery.js';
import { redactConfig } from './config.js';
import { summarize } from './scoring.js';
import { runId } from '../utils/fingerprint.js';
import type { ArgusConfig, Check, CheckContext, CheckResult, RunReport } from './types.js';
import { staticAnalysisCheck, repositoryHygieneCheck } from '../checks/static-analysis.js';
import { projectCommandChecks } from '../checks/project-commands.js';
import { supplyChainCheck } from '../checks/supply-chain.js';
import { apiContractCheck } from '../checks/api-contract.js';
import { webExperienceCheck } from '../checks/web-experience.js';
import { semanticReviewCheck } from '../checks/semantic-review.js';
import { result } from '../checks/helpers.js';
import { privacyIgnoreGlobs, protectCheckResults, protectDiscovery } from './privacy.js';

export interface ScanOptions {
  log?: (message: string) => void;
  includeSemanticReview?: boolean;
  signal?: AbortSignal;
}

async function safeCheck(check: Check, context: CheckContext, id: string, name: string): Promise<CheckResult> {
  const started = new Date();
  try {
    return await check(context);
  } catch (error) {
    return result(id, name, started, [], {
      status: 'error',
      required: true,
      summary: error instanceof Error ? error.stack ?? error.message : String(error),
    });
  }
}

function deduplicate(results: CheckResult[]): CheckResult[] {
  const seen = new Set<string>();
  return results.map((check) => ({
    ...check,
    findings: check.findings.filter((item) => {
      if (seen.has(item.fingerprint)) return false;
      seen.add(item.fingerprint);
      return true;
    }),
  }));
}

export async function scanProject(config: ArgusConfig, options: ScanOptions = {}): Promise<RunReport> {
  const started = new Date();
  const id = runId(started);
  const artifactsDirectory = path.resolve(config.root, '.argus', 'runs', id);
  await mkdir(artifactsDirectory, { recursive: true });
  const discovery = await discoverStack(config.root, privacyIgnoreGlobs(config));
  if (discovery.webBaseUrl && config.web.baseUrl === 'http://127.0.0.1:3000') {
    config.web.baseUrl = discovery.webBaseUrl;
  }
  const context: CheckContext = {
    config,
    discovery,
    artifactsDirectory,
    ...(options.signal ? { signal: options.signal } : {}),
    log: options.log ?? (() => undefined),
  };
  const checks: CheckResult[] = [];

  checks.push(await safeCheck(staticAnalysisCheck, context, 'static-analysis', 'Static security and quality analysis'));
  checks.push(await safeCheck(repositoryHygieneCheck, context, 'repository-hygiene', 'Repository and delivery hygiene'));
  try {
    checks.push(...await projectCommandChecks(context));
  } catch (error) {
    checks.push(result('project-commands', 'Project-native verification', new Date(), [], {
      status: 'error',
      required: true,
      summary: error instanceof Error ? error.message : String(error),
    }));
  }
  checks.push(await safeCheck(supplyChainCheck, context, 'supply-chain', 'Dependency vulnerability audit'));
  checks.push(await safeCheck(apiContractCheck, context, 'api-contract', 'API contract and safe smoke testing'));
  checks.push(await safeCheck(webExperienceCheck, context, 'web-experience', 'Cross-browser UI, UX and accessibility'));
  if (options.includeSemanticReview !== false) {
    try {
      checks.push(await semanticReviewCheck(context, checks));
    } catch (error) {
      checks.push(result('semantic-review', 'Model-powered adversarial QA review', new Date(), [], {
        status: 'error',
        required: false,
        summary: error instanceof Error ? error.message : String(error),
      }));
    }
  }

  const uniqueChecks = deduplicate(protectCheckResults(checks, config));
  const findings = uniqueChecks.flatMap((check) => check.findings);
  const finished = new Date();
  return {
    schemaVersion: '1.0',
    runId: id,
    startedAt: started.toISOString(),
    finishedAt: finished.toISOString(),
    durationMs: finished.getTime() - started.getTime(),
    root: config.privacy.mode === 'strict' ? '.' : config.root,
    profile: config.profile,
    discovery: protectDiscovery(discovery, config),
    config: redactConfig(config),
    checks: uniqueChecks,
    findings,
    summary: summarize(findings, uniqueChecks, config.qualityGate),
  };
}
