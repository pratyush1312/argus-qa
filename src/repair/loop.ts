import type { ArgusConfig, RepairAttempt, RepairLedger, RunReport } from '../core/types.js';
import { proposeRepair } from './openai-repair.js';
import { applyProposal, assertRepairableRepository, rollbackPatch } from './transaction.js';

export interface RepairLoopResult {
  report: RunReport;
  ledger: RepairLedger;
}

function highRiskCount(report: RunReport): number {
  return report.findings.filter((item) => ['blocker', 'critical', 'high'].includes(item.severity)).length;
}

export async function runRepairLoop(
  config: ArgusConfig,
  initial: RunReport,
  artifactDirectory: string,
  rescan: () => Promise<RunReport>,
  log: (message: string) => void,
): Promise<RepairLoopResult> {
  await assertRepairableRepository(config.root);
  let current = initial;
  const ledger: RepairLedger = {
    provider: config.repair.provider,
    model: config.repair.model,
    attempts: [],
  };

  for (let iteration = 1; iteration <= config.repair.maxIterations; iteration += 1) {
    if (current.summary.passed || current.summary.repairableFindings === 0) break;
    const started = new Date();
    let appliedPatch: string | undefined;
    let patchArtifact: string | undefined;
    let proposalSummary = '';
    let targetFindingIds: string[] = [];
    try {
      log(`Repair iteration ${iteration}: asking ${config.repair.model} for a minimal patch.`);
      const proposal = await proposeRepair(config, current);
      proposalSummary = proposal.summary;
      targetFindingIds = proposal.targetFindingIds;
      const applied = await applyProposal(config, proposal, artifactDirectory, iteration);
      appliedPatch = applied.patch;
      patchArtifact = applied.artifact;
      log(`Repair iteration ${iteration}: verifying ${applied.files.length} changed file(s) through the complete quality gate.`);
      const after = await rescan();
      const improvement = after.summary.score - current.summary.score;
      const addedHighRisk = highRiskCount(after) > highRiskCount(current);
      const accepted = improvement >= config.repair.minimumImprovement && !addedHighRisk;
      if (!accepted) {
        await rollbackPatch(config.root, applied.patch);
        const reason = addedHighRisk
          ? 'Rejected because verification introduced additional high-risk findings.'
          : `Rejected because the score improvement (${improvement}) was below the required ${config.repair.minimumImprovement}.`;
        ledger.attempts.push({
          iteration,
          startedAt: started.toISOString(),
          finishedAt: new Date().toISOString(),
          targetFindingIds,
          summary: proposalSummary,
          status: 'rejected',
          beforeScore: current.summary.score,
          afterScore: after.summary.score,
          reason,
          ...(patchArtifact ? { patchArtifact } : {}),
        });
        log(`Repair iteration ${iteration}: ${reason} Changes rolled back.`);
        break;
      }
      const attempt: RepairAttempt = {
        iteration,
        startedAt: started.toISOString(),
        finishedAt: new Date().toISOString(),
        targetFindingIds,
        summary: proposalSummary,
        status: 'accepted',
        beforeScore: current.summary.score,
        afterScore: after.summary.score,
        reason: `Accepted after a ${improvement}-point score improvement with no new high-risk findings.`,
        ...(patchArtifact ? { patchArtifact } : {}),
      };
      ledger.attempts.push(attempt);
      current = after;
      log(`Repair iteration ${iteration}: accepted (${attempt.beforeScore} → ${attempt.afterScore}).`);
    } catch (error) {
      if (appliedPatch) {
        try {
          await rollbackPatch(config.root, appliedPatch);
        } catch (rollbackError) {
          throw new AggregateError([error, rollbackError], 'Repair failed and automatic rollback also failed.');
        }
      }
      ledger.attempts.push({
        iteration,
        startedAt: started.toISOString(),
        finishedAt: new Date().toISOString(),
        targetFindingIds,
        summary: proposalSummary || 'Repair attempt failed before a proposal was accepted.',
        status: 'error',
        beforeScore: current.summary.score,
        reason: error instanceof Error ? error.message : String(error),
        ...(patchArtifact ? { patchArtifact } : {}),
      });
      break;
    }
  }
  current.repair = ledger;
  return { report: current, ledger };
}
