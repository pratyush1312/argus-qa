# Argus QA

> **Nothing escapes.** Evidence-driven QA across code, tests, security, supply chain, APIs, UI, UX, accessibility, performance, operations and AI safety—with transactional, verification-gated repair.

Argus is a stack-detecting QA agent for unfamiliar repositories. It combines deterministic tooling with an optional GPT-5.6 Sol adversarial reviewer. It does not treat a model’s opinion as proof: reproducible checks remain the authority, every finding carries evidence and confidence, and an automatic fix survives only when the complete quality gate improves.

## What the `god` profile verifies

| Surface | Verification |
|---|---|
| Code | Native lint, type checking, build, suspicious sinks, maintainability hazards |
| Tests | Project test suite, coverage command, missing-test detection, failed-check evidence |
| Security | Secret patterns, injection sinks, process execution, unsafe HTML, weak crypto, OWASP ASVS mapping |
| Supply chain | Lockfile hygiene and package-registry vulnerability audits |
| API | OpenAPI structure, operation identity, response coverage, mutating-operation security and safe GET/HEAD probes |
| UI | Chromium, Firefox and WebKit; mobile, tablet and desktop; runtime, console, network and overflow defects |
| UX | Page identity, heading structure, responsive behavior, interaction reachability and semantic AI review |
| Accessibility | axe-core plus targeted WCAG 2.2 AA checks, keyboard entry, target sizing and ARIA evidence |
| Visual | Full-page screenshots, approved baselines and pixel-diff artifacts |
| Performance | Lighthouse performance, accessibility, best-practices and SEO budgets |
| AI systems | Prompt boundary and model-to-tool execution heuristics, OWASP LLMSVS/AISVS-aware semantic review |
| Delivery | CI, documentation, license, security policy, deterministic reports and SARIF |

Argus uses [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) as its web-security baseline, [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for accessible experiences, [Playwright](https://playwright.dev/docs/accessibility-testing) for browser evidence, and [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview) for page-quality budgets.

## Quick start

Requires Node.js 22+.

```bash
npm install --save-dev argus-qa
npx playwright install chromium firefox webkit
npx argus init
```

Review `argus.config.yaml`, start with a deterministic scan, and explicitly trust only a repository you have inspected:

```bash
npx argus scan --profile god --trust --url http://127.0.0.1:3000
```

Generate or approve visual baselines:

```bash
npx argus baseline --profile god --trust --url http://127.0.0.1:3000
```

Run model-powered semantic review by explicitly opting into source and screenshot upload:

```bash
OPENAI_API_KEY=... npx argus scan --profile god --trust --ai
```

Repair the highest-priority compatible findings with GPT-5.6 Sol at `xhigh` effort:

```bash
OPENAI_API_KEY=... npx argus repair --profile god --trust --ai
```

The repair command requires a Git working tree. It validates the model’s unified diff, blocks protected paths, applies the patch, reruns the complete deterministic gate, rejects regressions, and reverses rejected changes.

## Profiles

- `smoke`: fast repository checks and one Chromium desktop route. Designed for local feedback.
- `balanced`: deterministic code and dependency gates plus Chromium mobile/desktop browser evidence.
- `god`: maximum route depth, Chromium/Firefox/WebKit, three viewports, Lighthouse budgets, visual regression, API analysis and AI-specific checks.

Higher coverage still requires project-specific test journeys. Configure authenticated setup, seed data and critical business routes in the target repository; a generic crawler cannot safely infer a bank transfer, checkout or destructive admin flow.

## Quality gate

Argus calculates a 0–100 score using severity, category and confidence. Security and supply-chain defects carry more weight than cosmetic issues. The final verdict also fails independently when:

- a finding meets or exceeds `qualityGate.failOn`;
- a required check fails or errors;
- a required check is skipped and `allowSkippedRequiredChecks` is false; or
- the numeric score is below `qualityGate.minimumScore`.

This prevents a pile of low-risk passes from averaging away a release-blocking vulnerability.

## Reports

Every run can emit:

- a concise terminal verdict;
- a standalone, filterable HTML evidence dashboard;
- full JSON for automation; and
- SARIF 2.1.0 for GitHub code scanning.

Artifacts default to `.argus/reports`. Browser screenshots, visual diffs, Lighthouse JSON and repair patches live under `.argus/runs` and `.argus/repairs`.

## Safe automation

Argus has two separate trust boundaries:

1. `--trust` permits project-owned scripts. Package scripts and build tools can execute arbitrary code.
2. `--ai` permits selected source, deterministic evidence and a bounded number of screenshots to be sent to the configured OpenAI model.

Neither permission implies the other. Secrets, private keys, `.env` files, Git internals and configured deny paths cannot be modified by automatic repair. Repository content is labeled as untrusted evidence in model requests to reduce prompt-injection risk.

See [the threat model](docs/THREAT_MODEL.md) and [architecture](docs/ARCHITECTURE.md) before enabling unattended repair.

## GitHub Actions

```yaml
name: Argus QA
on: [pull_request]

jobs:
  argus:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      security-events: write
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx playwright install --with-deps chromium firefox webkit
      - run: npm run build
      - run: npx argus scan --profile god --trust
      - uses: github/codeql-action/upload-sarif@v3
        if: always()
        with:
          sarif_file: .argus/reports/argus-report.sarif
```

Keep repair in a separately approved workflow. Do not grant an automatic repair job write access to protected branches.

## Honest limits

No tool can literally prove that it checked “everything.” Automated accessibility testing does not establish full WCAG conformance; security scanning does not replace threat modeling or penetration testing; visual diffs cannot decide whether a deliberate design change is tasteful; and an AI reviewer can be wrong. Argus is designed to expose those limits through confidence, skipped-check status and missing-evidence reporting rather than manufacture certainty.

## Development

```bash
npm ci
npm run setup:browsers
npm run verify
npm run test:e2e
```

Unit-testable modules maintain a 70%+ coverage gate; browser and model-provider boundaries have dedicated integration workflows.

## License

MIT
