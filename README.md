# Argus QA

> **Nothing escapes. Nothing leaves.** Zero-key, local-first QA across code, tests, security, APIs, UI, UX, accessibility and operations.

Argus is a stack-detecting QA agent for repositories created by people or coding agents such as Codex, Claude, Bolt, Lovable and similar tools. The default scan is deterministic, requires no OpenAI key, uploads nothing, excludes sensitive paths, blocks third-party browser requests and redacts raw evidence before reports are written. External AI review remains a separate optional mode; it is not part of the local-only path.

## Plug it into any GitHub project

Add one workflow—no API key or secret:

```yaml
name: Argus QA
on: [pull_request]

permissions:
  contents: read

jobs:
  qa:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: pratyush1312/argus-qa@v1
        with:
          profile: god
          privacy: strict
```

The action detects the stack, runs the repository's own lint/tests/build, and performs applicable local checks. Plotly Dash is detected automatically, including its conventional `app.py` entry point and port `8050`. Pass `url` when a project uses a custom address.

## What the `god` profile verifies

| Surface | Verification |
|---|---|
| Code | Native lint, type checking, build, suspicious sinks, maintainability hazards |
| Tests | Project test suite, coverage command, missing-test detection, failed-check evidence |
| Security | Secret patterns, injection sinks, process execution, unsafe HTML, weak crypto, OWASP ASVS mapping |
| Supply chain | Local lockfile hygiene; optional registry vulnerability audits outside strict mode |
| API | OpenAPI structure, operation identity, response coverage, mutating-operation security and safe GET/HEAD probes |
| UI | Chromium, Firefox and WebKit; mobile, tablet and desktop; runtime, console, network and overflow defects |
| UX | Page identity, heading structure, responsive behavior, interaction reachability and semantic AI review |
| Accessibility | axe-core plus targeted WCAG 2.2 AA checks, keyboard entry, target sizing and ARIA evidence |
| Visual | Optional screenshots, approved baselines and pixel diffs in standard mode only |
| Performance | Local heuristics in strict mode; optional Lighthouse audits in standard mode |
| AI systems | Prompt boundary and model-to-tool execution heuristics, OWASP LLMSVS/AISVS-aware semantic review |
| Delivery | CI, documentation, license, security policy, deterministic reports and SARIF |

Argus uses [OWASP ASVS 5.0](https://owasp.org/www-project-application-security-verification-standard/) as its web-security baseline, [WCAG 2.2](https://www.w3.org/TR/WCAG22/) for accessible experiences, [Playwright](https://playwright.dev/docs/accessibility-testing) for browser evidence, and [Lighthouse](https://developer.chrome.com/docs/lighthouse/overview) for page-quality budgets.

## Local installation

Requires Node.js 22+.

```bash
npm install --save-dev github:pratyush1312/argus-qa#v1
npx playwright install chromium firefox webkit
npx argus init
```

Review `argus.config.yaml`, start with a deterministic scan, and explicitly trust only a repository you have inspected:

```bash
npx argus scan --profile god --trust --local-only --url http://127.0.0.1:3000
```

No `OPENAI_API_KEY` is needed. For Plotly Dash, omit `--url` when the app uses its default port:

```bash
npx argus scan --profile god --trust --local-only
```

## Strict privacy boundary

Strict mode is the default. It:

- never invokes OpenAI or another model provider;
- excludes `.env`, keys, secrets, transcripts, recordings, uploads, exports, backups and configured private-data paths;
- strips inherited credentials from project test/build/start processes;
- blocks browser requests outside the tested app's origin unless an origin is explicitly allowed;
- does not capture screenshots, raw DOM node content, raw console errors, command output or Lighthouse reports;
- removes evidence strings, string metadata, URL credentials, query parameters and fragments before reports are written; and
- skips remote package-registry audits and Lighthouse because those checks require network access.

Argus must still inspect non-denied source files locally and render the tested page in memory; otherwise it cannot perform QA. Test staging systems with synthetic data. `--trust` permits project-owned scripts, so run unknown repositories in an ephemeral runner with no secrets—the project itself may contain code that uses the network.

Customize excluded paths and same-origin exceptions in `argus.config.yaml`. See [the privacy model](docs/PRIVACY.md).

Generate or approve visual baselines only after deliberately switching to standard privacy:

```bash
npx argus baseline --profile god --trust --privacy standard --url http://127.0.0.1:3000
```

Optional model-powered review requires both an explicit privacy downgrade and an API key:

```bash
OPENAI_API_KEY=... npx argus scan --profile god --trust --privacy standard --ai
```

Repair the highest-priority compatible findings with GPT-5.6 Sol at `xhigh` effort:

```bash
OPENAI_API_KEY=... npx argus repair --profile god --trust --privacy standard --ai
```

The repair command requires a Git working tree. It validates the model’s unified diff, blocks protected paths, applies the patch, reruns the complete deterministic gate, rejects regressions, and reverses rejected changes.

## Profiles

- `smoke`: fast repository checks and one Chromium desktop route. Designed for local feedback.
- `balanced`: deterministic code and dependency gates plus Chromium mobile/desktop browser evidence.
- `god`: maximum route depth, Chromium/Firefox/WebKit, three viewports and API analysis. Standard mode can additionally enable Lighthouse, visual regression and optional AI review.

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

Sanitized reports default to `.argus/reports`. Strict mode does not retain browser screenshots, visual diffs, Lighthouse JSON, raw logs or source evidence.

## Safe automation

Argus has three separate trust boundaries:

1. Strict privacy controls Argus's own reads, writes and network access.
2. `--trust` permits project-owned scripts. Package scripts and build tools can execute arbitrary code.
3. `--ai` permits selected source, deterministic evidence and a bounded number of screenshots to be sent to the configured model, and therefore requires `--privacy standard`.

Neither permission implies the other. Secrets, private keys, `.env` files, Git internals and configured deny paths cannot be modified by automatic repair. Repository content is labeled as untrusted evidence in model requests to reduce prompt-injection risk.

See [the threat model](docs/THREAT_MODEL.md) and [architecture](docs/ARCHITECTURE.md) before enabling unattended repair.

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
