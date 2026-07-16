# Privacy model

Argus `strict` mode is designed for zero-key QA in repositories and staging applications that may contain confidential business data.

## Data flow

All deterministic analysis executes on the local machine or CI runner. Argus does not include telemetry. It does not call OpenAI or any other model provider in strict mode. Reports contain normalized findings and scores, not raw source snippets, browser text, command output, screenshots or response bodies.

## Default exclusions

Strict mode excludes common locations for environment files, credentials, transcripts, recordings, uploads, exports, backups, private data and customer data. Extend `privacy.denyPaths` for project-specific data locations before scanning.

## Browser isolation

The browser may contact the configured application origin and explicitly listed `privacy.allowedOrigins`. Other requests are aborted. Query parameters and URL fragments are removed from discovered crawl routes and report text. Service workers are blocked. Screenshots, traces, HAR files and Lighthouse reports are not captured.

## Trusted project commands

`--trust` runs the target repository's own lint, test, coverage, build and start commands. In strict mode Argus provides a minimal environment without inherited tokens and sets common telemetry opt-out variables. The target program is still arbitrary code: it can read files or initiate network requests on its own. Use an ephemeral CI runner with no production secrets and synthetic data when the repository is not fully trusted.

## Intentional privacy downgrade

`privacy.mode: standard` permits richer evidence according to configuration. External AI is still disabled until `--ai` is supplied. Enabling `--ai` can send selected source, findings and screenshots to the configured provider; it cannot be combined with strict mode.
