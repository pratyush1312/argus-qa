import { writeFile } from 'node:fs/promises';
import type { RunReport } from '../core/types.js';

export async function writeJsonReport(report: RunReport, destination: string): Promise<void> {
  await writeFile(destination, `${JSON.stringify(report, null, 2)}\n`);
}
