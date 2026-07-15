# Contributing

Argus accepts focused changes with reproducible evidence.

1. Open an issue for significant architecture or policy changes.
2. Add or update tests for behavior changes.
3. Run `npm run verify`.
4. Run `npm run test:e2e` after installing Playwright Chromium when browser behavior changes.
5. Explain the risk, evidence and verification in the pull request.

Checks must distinguish pass, fail, skip and error. Do not convert missing tooling into a pass, emit unredacted secret evidence, or add an autofix that lowers a quality gate.
