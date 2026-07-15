import chalk from 'chalk';
import type { RunReport, Severity } from '../core/types.js';

const severityColor: Record<Severity, (value: string) => string> = {
  blocker: chalk.bgRed.white.bold,
  critical: chalk.redBright.bold,
  high: chalk.red,
  medium: chalk.yellow,
  low: chalk.cyan,
  info: chalk.gray,
};

export function consoleReport(report: RunReport): string {
  const lines: string[] = [];
  const verdict = report.summary.passed ? chalk.green.bold('PASS') : chalk.red.bold('FAIL');
  lines.push('');
  lines.push(chalk.bold('ARGUS QA') + chalk.gray('  nothing escapes'));
  lines.push(`${verdict}  Score ${chalk.bold(String(report.summary.score))}/100  Profile ${chalk.bold(report.profile)}`);
  lines.push(chalk.gray(`${report.discovery.languages.join(', ') || 'Unknown stack'}${report.discovery.frameworks.length ? ` · ${report.discovery.frameworks.join(', ')}` : ''}`));
  lines.push('');
  for (const check of report.checks) {
    const marker = check.status === 'passed' ? chalk.green('✓')
      : check.status === 'skipped' ? chalk.gray('–')
        : check.status === 'failed' ? chalk.red('✕') : chalk.magenta('!');
    lines.push(`${marker} ${check.name} ${chalk.gray(`(${check.durationMs} ms)`)}${check.summary ? ` — ${check.summary}` : ''}`);
  }
  const important = report.findings
    .filter((item) => item.severity !== 'info')
    .slice(0, 30);
  if (important.length > 0) {
    lines.push('');
    lines.push(chalk.bold(`Top findings (${report.findings.length} total)`));
    for (const item of important) {
      const location = item.location ? ` ${chalk.gray(`${item.location.path}${item.location.line ? `:${item.location.line}` : ''}`)}` : '';
      lines.push(`  ${severityColor[item.severity](item.severity.toUpperCase())} ${item.title}${location}`);
      lines.push(`    ${item.description}`);
    }
    if (report.findings.length > important.length) lines.push(chalk.gray(`  … ${report.findings.length - important.length} additional findings are in the HTML/JSON reports.`));
  }
  if (report.repair?.attempts.length) {
    lines.push('');
    lines.push(chalk.bold('Repair ledger'));
    for (const attempt of report.repair.attempts) {
      lines.push(`  ${attempt.status === 'accepted' ? chalk.green('✓') : chalk.red('✕')} Iteration ${attempt.iteration}: ${attempt.reason}`);
    }
  }
  lines.push('');
  return lines.join('\n');
}
