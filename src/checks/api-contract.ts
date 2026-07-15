import { readFile } from 'node:fs/promises';
import path from 'node:path';
import YAML from 'yaml';
import type { CheckContext, CheckResult, Finding, Severity } from '../core/types.js';
import { finding } from '../utils/fingerprint.js';
import { result, skipped } from './helpers.js';

interface OpenApiOperation {
  operationId?: string;
  summary?: string;
  responses?: Record<string, unknown>;
  security?: unknown[];
  deprecated?: boolean;
}

interface OpenApiDocument {
  openapi?: string;
  swagger?: string;
  info?: { title?: string; version?: string; description?: string };
  servers?: Array<{ url?: string }>;
  security?: unknown[];
  paths?: Record<string, Partial<Record<string, OpenApiOperation>>>;
}

const httpMethods = ['get', 'post', 'put', 'patch', 'delete', 'options', 'head'] as const;

async function loadDocument(file: string): Promise<OpenApiDocument> {
  const content = await readFile(file, 'utf8');
  return (file.endsWith('.json') ? JSON.parse(content) : YAML.parse(content)) as OpenApiDocument;
}

function severityForStatus(status: number): Severity {
  if (status >= 500) return 'high';
  if (status >= 400) return 'medium';
  return 'low';
}

export async function apiContractCheck(context: CheckContext): Promise<CheckResult> {
  const started = new Date();
  const enabled = context.config.api.enabled === true
    || (context.config.api.enabled === 'auto' && context.discovery.apiSpecifications.length > 0);
  if (!enabled) return skipped('api-contract', 'API contract and safe smoke testing', started, 'No OpenAPI specification was discovered.', false);

  const relative = context.config.api.specification === 'auto'
    ? context.discovery.apiSpecifications[0]
    : context.config.api.specification;
  if (!relative) return skipped('api-contract', 'API contract and safe smoke testing', started, 'API testing is enabled but no specification was selected.', true);
  const findings: Finding[] = [];
  let document: OpenApiDocument;
  try {
    document = await loadDocument(path.resolve(context.config.root, relative));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    findings.push(finding({
      id: 'api-invalid-document',
      title: 'API specification cannot be parsed',
      description: message,
      severity: 'high',
      category: 'api',
      confidence: 'high',
      source: 'argus-openapi',
      location: { path: relative, line: 1 },
      remediation: 'Repair the YAML or JSON syntax and validate the document as OpenAPI 3.x.',
      repairable: true,
    }));
    return result('api-contract', 'API contract and safe smoke testing', started, findings);
  }

  if (!document.openapi && !document.swagger) {
    findings.push(finding({
      id: 'api-version-missing',
      title: 'OpenAPI version is missing',
      description: 'The document does not declare an openapi or swagger version.',
      severity: 'high',
      category: 'api',
      confidence: 'high',
      source: 'argus-openapi',
      location: { path: relative, line: 1 },
      remediation: 'Declare a supported OpenAPI version and validate the entire document.',
      repairable: true,
    }));
  }
  if (!document.info?.title || !document.info.version) {
    findings.push(finding({
      id: 'api-info-incomplete',
      title: 'API metadata is incomplete',
      description: 'The API contract should provide both info.title and info.version.',
      severity: 'medium',
      category: 'api',
      confidence: 'high',
      source: 'argus-openapi',
      location: { path: relative, line: 1 },
      remediation: 'Add stable API title and version metadata.',
      repairable: true,
    }));
  }

  const operationIds = new Map<string, string>();
  const safeOperations: Array<{ route: string; method: 'get' | 'head'; responses: string[] }> = [];
  for (const [route, pathItem] of Object.entries(document.paths ?? {})) {
    for (const method of httpMethods) {
      const operation = pathItem[method];
      if (!operation) continue;
      const operationKey = `${method.toUpperCase()} ${route}`;
      if (!operation.operationId) {
        findings.push(finding({
          id: `api-operation-id:${operationKey}`,
          title: 'API operationId is missing',
          description: `${operationKey} cannot be referenced reliably by generated clients and test tooling.`,
          severity: 'low',
          category: 'api',
          confidence: 'high',
          source: 'argus-openapi',
          location: { path: relative, line: 1 },
          remediation: 'Add a unique, stable operationId.',
          repairable: true,
        }));
      } else if (operationIds.has(operation.operationId)) {
        findings.push(finding({
          id: `api-duplicate-operation:${operation.operationId}`,
          title: 'Duplicate API operationId',
          description: `${operation.operationId} is used by ${operationIds.get(operation.operationId)} and ${operationKey}.`,
          severity: 'high',
          category: 'api',
          confidence: 'high',
          source: 'argus-openapi',
          location: { path: relative, line: 1 },
          remediation: 'Assign a unique stable identifier to every operation.',
          repairable: true,
        }));
      } else {
        operationIds.set(operation.operationId, operationKey);
      }
      const responses = Object.keys(operation.responses ?? {});
      if (responses.length === 0) {
        findings.push(finding({
          id: `api-responses:${operationKey}`,
          title: 'API operation has no documented responses',
          description: `${operationKey} does not define success or error behavior.`,
          severity: 'medium',
          category: 'api',
          confidence: 'high',
          source: 'argus-openapi',
          location: { path: relative, line: 1 },
          remediation: 'Document expected success and error response schemas.',
          repairable: true,
        }));
      }
      if (['post', 'put', 'patch', 'delete'].includes(method) && document.security === undefined && operation.security === undefined) {
        findings.push(finding({
          id: `api-security:${operationKey}`,
          title: 'Mutating API operation has no declared security requirement',
          description: `${operationKey} is mutating and the contract declares no global or operation-level security scheme.`,
          severity: 'high',
          category: 'security',
          confidence: 'medium',
          source: 'argus-openapi',
          location: { path: relative, line: 1 },
          remediation: 'Declare and enforce authentication and authorization, or explicitly document why the endpoint is intentionally public.',
          standards: ['OWASP ASVS 5.0 V4', 'OWASP ASVS 5.0 V5'],
          repairable: false,
        }));
      }
      if ((method === 'get' || method === 'head') && !route.includes('{')) safeOperations.push({ route, method, responses });
    }
  }

  const baseUrl = context.config.api.baseUrl ?? document.servers?.find((server) => server.url?.startsWith('http'))?.url;
  if (baseUrl && context.config.execution.trustProject) {
    for (const operation of safeOperations.slice(0, context.config.profile === 'god' ? 50 : 15)) {
      const url = new URL(operation.route.replace(/^\//, ''), `${baseUrl.replace(/\/$/, '')}/`);
      try {
        const response = await fetch(url, {
          method: operation.method.toUpperCase(),
          redirect: 'manual',
          signal: AbortSignal.timeout(15_000),
          headers: { 'user-agent': 'Argus-QA/0.1 safe-smoke-test' },
        });
        const documented = operation.responses.includes(String(response.status))
          || operation.responses.some((entry) => /^\dXX$/i.test(entry) && entry.startsWith(String(response.status)[0] ?? ''))
          || operation.responses.includes('default');
        if (response.status >= 400 || !documented) {
          findings.push(finding({
            id: `api-runtime:${operation.method}:${operation.route}:${response.status}`,
            title: response.status >= 500 ? 'API smoke test returned a server error' : 'API runtime response diverges from its contract',
            description: `${operation.method.toUpperCase()} ${operation.route} returned ${response.status}${documented ? '' : ', which is not documented'}.`,
            severity: severityForStatus(response.status),
            category: 'api',
            confidence: 'high',
            source: 'argus-api-smoke',
            evidence: `${response.status} ${response.statusText}`,
            remediation: 'Align implementation and contract, then add a regression test for this response.',
            repairable: true,
          }));
        }
      } catch (error) {
        findings.push(finding({
          id: `api-unreachable:${operation.method}:${operation.route}`,
          title: 'API endpoint could not be reached',
          description: error instanceof Error ? error.message : String(error),
          severity: 'medium',
          category: 'api',
          confidence: 'high',
          source: 'argus-api-smoke',
          remediation: 'Confirm the API base URL and service readiness before the QA run.',
          repairable: false,
        }));
      }
    }
  }

  return result('api-contract', 'API contract and safe smoke testing', started, findings, {
    summary: `Validated ${operationIds.size} named API operations in ${relative}${baseUrl ? ' and evaluated safe runtime probes' : ''}.`,
  });
}
