import { writeFile } from 'node:fs/promises';
import type { Finding, RunReport, Severity } from '../core/types.js';

function level(severity: Severity): 'error' | 'warning' | 'note' {
  if (['blocker', 'critical', 'high'].includes(severity)) return 'error';
  if (severity === 'medium') return 'warning';
  return 'note';
}

function location(item: Finding): unknown[] {
  if (!item.location) return [];
  return [{
    physicalLocation: {
      artifactLocation: { uri: item.location.path.replaceAll('\\', '/') },
      region: {
        startLine: item.location.line ?? 1,
        startColumn: item.location.column ?? 1,
        ...(item.location.endLine ? { endLine: item.location.endLine } : {}),
      },
    },
  }];
}

export async function writeSarifReport(report: RunReport, destination: string): Promise<void> {
  const rules = [...new Map(report.findings.map((item) => [item.id.split(':')[0], item])).entries()].map(([id, item]) => ({
    id,
    shortDescription: { text: item.title },
    fullDescription: { text: item.description },
    defaultConfiguration: { level: level(item.severity) },
    ...(item.helpUrl ? { helpUri: item.helpUrl } : {}),
    properties: { category: item.category, severity: item.severity, standards: item.standards ?? [] },
  }));
  const sarif = {
    $schema: 'https://json.schemastore.org/sarif-2.1.0.json',
    version: '2.1.0',
    runs: [{
      tool: {
        driver: {
          name: 'Argus QA',
          informationUri: 'https://github.com/',
          semanticVersion: '0.1.0',
          rules,
        },
      },
      results: report.findings.map((item) => ({
        ruleId: item.id.split(':')[0],
        level: level(item.severity),
        message: { text: `${item.title}: ${item.description}` },
        locations: location(item),
        partialFingerprints: { argusFingerprint: item.fingerprint },
        properties: {
          severity: item.severity,
          category: item.category,
          confidence: item.confidence,
          source: item.source,
          remediation: item.remediation,
        },
      })),
    }],
  };
  await writeFile(destination, `${JSON.stringify(sarif, null, 2)}\n`);
}
