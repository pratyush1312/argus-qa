# Architecture

Argus is a staged evidence pipeline, not a monolithic model prompt.

```mermaid
flowchart TD
  A[Stack discovery] --> B[Deterministic checks]
  B --> C[Browser and API evidence]
  C --> D[Optional semantic review]
  D --> E[Quality gate and reports]
  E -->|Repair requested| F[Minimal patch proposal]
  F --> G[Path and patch validation]
  G --> H[Full deterministic rescan]
  H -->|Improves with no new high risk| I[Accept patch]
  H -->|Fails policy| J[Reverse patch]
```

## Design invariants

1. Deterministic evidence outranks model judgment.
2. Findings are immutable evidence records with stable fingerprints.
3. Failed and skipped checks affect the verdict even when they emit no defect count.
4. Model review and project execution require independent consent.
5. Repairs are bounded unified diffs, never arbitrary model-owned shell sessions.
6. A patch cannot weaken tests, thresholds or checks to manufacture a pass.
7. The full quality gate verifies every candidate fix.

## Extension model

Each check accepts a `CheckContext` and returns a `CheckResult`. A result contains status, duration, findings and artifact paths. New checks should:

- avoid side effects unless the repository is trusted;
- attach concrete evidence and confidence;
- identify the standard or policy being tested;
- distinguish “not tested” from “passed”; and
- emit stable fingerprints so baselines can suppress only a specific accepted risk.

Reporters consume one normalized `RunReport`; they never rescan or alter verdicts.
