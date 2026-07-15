import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import type { ArgusConfig, RunReport } from '../core/types.js';
import { consoleReport } from './console.js';
import { writeHtmlReport } from './html.js';
import { writeJsonReport } from './json.js';
import { writeSarifReport } from './sarif.js';

export interface ReportArtifacts {
  directory: string;
  console?: string;
  html?: string;
  json?: string;
  sarif?: string;
}

export async function writeReports(report: RunReport, config: ArgusConfig): Promise<ReportArtifacts> {
  const directory = path.resolve(config.root, config.reporters.directory);
  await mkdir(directory, { recursive: true });
  const artifacts: ReportArtifacts = { directory };
  for (const format of config.reporters.formats) {
    if (format === 'console') {
      artifacts.console = consoleReport(report);
      process.stdout.write(artifacts.console);
    } else if (format === 'json') {
      const destination = path.join(directory, 'argus-report.json');
      await writeJsonReport(report, destination);
      artifacts.json = destination;
    } else if (format === 'html') {
      const destination = path.join(directory, 'argus-report.html');
      await writeHtmlReport(report, destination);
      artifacts.html = destination;
    } else if (format === 'sarif') {
      const destination = path.join(directory, 'argus-report.sarif');
      await writeSarifReport(report, destination);
      artifacts.sarif = destination;
    }
  }
  return artifacts;
}
