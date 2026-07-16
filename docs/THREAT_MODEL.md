# Threat model

Argus assumes the target repository, its dependencies, scripts, logs, screenshots and documentation may be malicious.

## Protected assets

- source integrity and the developer’s pre-existing working changes;
- credentials and private configuration;
- CI identity, tokens and protected branches;
- model-provider data boundaries;
- the accuracy of release-gate evidence.

## Primary threats and controls

| Threat | Control |
|---|---|
| Malicious package/build script | Project commands require explicit `--trust`; run untrusted repositories in an isolated disposable environment |
| Prompt injection in source or logs | Repository material is explicitly treated as untrusted evidence; model output is schema-constrained and cannot directly run tools |
| Model edits credentials | Deny-path enforcement blocks `.env`, keys, Git internals and configured secret paths |
| Model hides a failure | Repair prompt forbids weakening gates; full rescan compares score and high-risk count; rejected patches are reversed |
| Patch escapes repository | Absolute paths and `..` traversal are rejected before `git apply --check` |
| Destructive endpoint crawl | Browser crawler excludes destructive-looking routes; API runtime probes default to parameter-free GET/HEAD only |
| Secret leakage in reports | Built-in secret evidence is redacted; reports should still be handled as internal security artifacts |
| Customer content retained by QA | Strict mode denies configured data paths, withholds DOM text and raw logs, disables screenshots, and sanitizes reports before writing |
| Browser leaks data to analytics/CDNs | Strict mode permits only the tested origin and explicit allowlisted origins |
| CI credentials inherited by project tools | Strict mode starts trusted project commands with a minimal environment instead of inheriting runner secrets |
| False assurance | Skipped required checks fail by default; semantic findings include confidence; documentation states non-conformance limits |

## Deployment guidance

- Run external pull requests in ephemeral workers with no production credentials.
- Use strict privacy with synthetic staging data for ordinary QA.
- Keep CI permissions read-only except the SARIF upload permission.
- Place repair in a manual, separately approved workflow and review its diff.
- Use organization-approved data controls before enabling `--ai` on proprietary code.
- Never expose an authenticated production base URL to generic crawler mode.
