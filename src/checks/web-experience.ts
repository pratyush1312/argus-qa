import { access, copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { execaCommand, type ResultPromise } from 'execa';
import { chromium, firefox, webkit, type Browser, type BrowserType, type Page } from 'playwright';
import { PNG } from 'pngjs';
import pixelmatch from 'pixelmatch';
import lighthouse from 'lighthouse';
import { launch as launchChrome } from 'chrome-launcher';
import type { CheckContext, CheckResult, Finding, Severity } from '../core/types.js';
import { finding } from '../utils/fingerprint.js';
import { result, skipped } from './helpers.js';

interface AxeViolation {
  id: string;
  impact: 'minor' | 'moderate' | 'serious' | 'critical' | null;
  help: string;
  helpUrl: string;
  description: string;
  tags: string[];
  nodes: Array<{ html: string; target: string[]; failureSummary?: string }>;
}

interface PageHeuristics {
  title: string;
  lang: string;
  hasViewportMeta: boolean;
  horizontalOverflow: number;
  domNodes: number;
  headings: Array<{ level: number; text: string }>;
  smallTargets: Array<{ selector: string; width: number; height: number; text: string }>;
}

interface ServerHandle {
  process?: ResultPromise;
  owned: boolean;
}

function safeName(value: string): string {
  const normalized = value.replace(/^https?:\/\//, '').replace(/[^a-z0-9._-]+/gi, '-').replace(/^-|-$/g, '');
  return normalized.slice(0, 140) || 'root';
}

async function exists(file: string): Promise<boolean> {
  try {
    await access(file);
    return true;
  } catch {
    return false;
  }
}

async function isReachable(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(3_000), redirect: 'manual' });
    return response.status < 500;
  } catch {
    return false;
  }
}

async function waitForServer(url: string, timeoutMs = 90_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await isReachable(url)) return true;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return false;
}

async function ensureServer(context: CheckContext): Promise<ServerHandle> {
  if (await isReachable(context.config.web.baseUrl)) return { owned: false };
  const configured = context.config.web.startCommand;
  const command = configured === 'auto' ? context.discovery.webStartCommand : configured;
  if (!command || !context.config.execution.trustProject) return { owned: false };
  context.log(`Starting web application: ${command}`);
  const strictEnvironment = context.config.privacy.mode === 'strict';
  const child = execaCommand(command, {
    cwd: context.config.root,
    shell: true,
    reject: false,
    extendEnv: !strictEnvironment,
    env: {
      ...(strictEnvironment ? {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: process.env.TMPDIR,
        LANG: process.env.LANG ?? 'C.UTF-8',
      } : {}),
      CI: 'true',
      NODE_ENV: 'test',
      ARGUS_QA: '1',
      FORCE_COLOR: '0',
      DO_NOT_TRACK: '1',
      NEXT_TELEMETRY_DISABLED: '1',
      GATSBY_TELEMETRY_DISABLED: '1',
      NUXT_TELEMETRY_DISABLED: '1',
    },
    ...(context.signal ? { cancelSignal: context.signal } : {}),
  });
  void child.catch(() => undefined);
  const ready = await waitForServer(context.config.web.baseUrl);
  if (!ready) child.kill('SIGTERM');
  return { process: child, owned: ready };
}

function impactSeverity(impact: AxeViolation['impact']): Severity {
  if (impact === 'critical') return 'critical';
  if (impact === 'serious') return 'high';
  if (impact === 'moderate') return 'medium';
  return 'low';
}

async function collectHeuristics(page: Page, includeText: boolean): Promise<PageHeuristics> {
  return page.evaluate(({ revealText }) => {
    const selectorFor = (element: Element): string => {
      if (element.id) return `#${CSS.escape(element.id)}`;
      const tag = element.tagName.toLowerCase();
      const parent = element.parentElement;
      if (!parent) return tag;
      const peers = [...parent.children].filter((child) => child.tagName === element.tagName);
      return peers.length === 1 ? tag : `${tag}:nth-of-type(${peers.indexOf(element) + 1})`;
    };
    const interactive = [...document.querySelectorAll<HTMLElement>(
      'a[href], button, input:not([type="hidden"]), select, textarea, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])',
    )];
    const smallTargets = interactive.flatMap((element) => {
      const style = getComputedStyle(element);
      const rectangle = element.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || rectangle.width === 0 || rectangle.height === 0) return [];
      if (rectangle.width >= 24 && rectangle.height >= 24) return [];
      return [{
        selector: selectorFor(element),
        width: Math.round(rectangle.width),
        height: Math.round(rectangle.height),
        text: revealText ? (element.getAttribute('aria-label') ?? element.textContent ?? '').trim().slice(0, 80) : '',
      }];
    });
    return {
      title: document.title.trim() ? (revealText ? document.title.trim() : '[present]') : '',
      lang: document.documentElement.lang.trim(),
      hasViewportMeta: Boolean(document.querySelector('meta[name="viewport"]')),
      horizontalOverflow: Math.max(0, document.documentElement.scrollWidth - document.documentElement.clientWidth),
      domNodes: document.querySelectorAll('*').length,
      headings: [...document.querySelectorAll('h1,h2,h3,h4,h5,h6')].map((heading) => ({
        level: Number(heading.tagName[1]),
        text: revealText ? (heading.textContent || '').trim().slice(0, 100) : '',
      })),
      smallTargets: smallTargets.slice(0, 50),
    };
  }, { revealText: includeText });
}

function heuristicFindings(route: string, viewport: string, data: PageHeuristics): Finding[] {
  const findings: Finding[] = [];
  const add = (id: string, title: string, description: string, severity: Severity, category: 'ui' | 'ux' | 'accessibility' | 'performance', remediation: string, standards?: string[]): void => {
    findings.push(finding({
      id: `${id}:${route}:${viewport}`,
      title,
      description,
      severity,
      category,
      confidence: 'high',
      source: 'argus-browser',
      evidence: `${route} at ${viewport}`,
      remediation,
      ...(standards ? { standards } : {}),
      repairable: true,
      metadata: { route, viewport },
    }));
  };
  if (!data.title) add('ux-title', 'Document title is missing', 'The page has no meaningful browser or assistive-technology title.', 'medium', 'ux', 'Add a unique, concise title that describes the page.', ['WCAG 2.2 2.4.2']);
  if (!data.lang) add('a11y-lang', 'Document language is missing', 'Screen readers cannot reliably select pronunciation rules.', 'medium', 'accessibility', 'Set a valid lang attribute on the html element.', ['WCAG 2.2 3.1.1']);
  if (!data.hasViewportMeta) add('ui-viewport', 'Responsive viewport declaration is missing', 'Mobile browsers may render the page at a desktop layout width.', 'high', 'ui', 'Add a width=device-width, initial-scale=1 viewport meta element.');
  if (data.horizontalOverflow > 2) add('ui-overflow', 'Page overflows horizontally', `Content exceeds the viewport by ${data.horizontalOverflow}px.`, 'high', 'ui', 'Find the overflowing element and use responsive sizing, wrapping, or containment.', ['WCAG 2.2 1.4.10']);
  if (data.domNodes > 3_000) add('ui-dom-size', 'Excessive DOM size', `The page renders ${data.domNodes.toLocaleString()} elements.`, 'medium', 'performance', 'Virtualize large collections and remove unnecessary wrappers or hidden duplicate trees.');
  if (data.smallTargets.length > 0) {
    add('a11y-target-size', 'Interactive targets are too small', `${data.smallTargets.length} visible targets are smaller than 24×24 CSS pixels. Examples: ${data.smallTargets.slice(0, 3).map((target) => `${target.selector} (${target.width}×${target.height})`).join(', ')}.`, 'medium', 'accessibility', 'Increase the target size or provide sufficient spacing around inline exceptions.', ['WCAG 2.2 2.5.8']);
  }
  for (let index = 1; index < data.headings.length; index += 1) {
    const previous = data.headings[index - 1];
    const current = data.headings[index];
    if (previous && current && current.level > previous.level + 1) {
      add('a11y-heading-order', 'Heading hierarchy skips a level', `Heading level jumps from h${previous.level} to h${current.level}${current.text ? ` near “${current.text}”` : ''}.`, 'low', 'accessibility', 'Use headings to reflect document structure without skipping levels.');
      break;
    }
  }
  return findings;
}

async function lighthouseFindings(context: CheckContext, routes: string[], artifacts: string[]): Promise<Finding[]> {
  if (!context.config.web.lighthouse.enabled || routes.length === 0) return [];
  const findings: Finding[] = [];
  let chrome: Awaited<ReturnType<typeof launchChrome>> | undefined;
  try {
    chrome = await launchChrome({
      chromePath: chromium.executablePath(),
      chromeFlags: ['--headless=new', '--no-sandbox', '--disable-gpu'],
    });
    for (const route of routes.slice(0, context.config.profile === 'god' ? 10 : 3)) {
      const audit = await lighthouse(route, {
        port: chrome.port,
        output: 'json',
        logLevel: 'error',
        onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'],
        formFactor: 'mobile',
        screenEmulation: { mobile: true, width: 375, height: 812, deviceScaleFactor: 1, disabled: false },
        throttlingMethod: 'simulate',
      });
      if (!audit) continue;
      let reportPath: string | undefined;
      if (context.config.privacy.storeArtifacts) {
        reportPath = path.join(context.artifactsDirectory, 'lighthouse', `${safeName(route)}.json`);
        await mkdir(path.dirname(reportPath), { recursive: true });
        await writeFile(reportPath, JSON.stringify(audit.lhr, null, 2));
        artifacts.push(reportPath);
      }
      const categories = [
        ['performance', 'performance', context.config.web.lighthouse.performance],
        ['accessibility', 'accessibility', context.config.web.lighthouse.accessibility],
        ['best-practices', 'ui', context.config.web.lighthouse.bestPractices],
        ['seo', 'ux', context.config.web.lighthouse.seo],
      ] as const;
      for (const [categoryId, category, threshold] of categories) {
        const score = Math.round((audit.lhr.categories[categoryId]?.score ?? 0) * 100);
        if (score >= threshold) continue;
        findings.push(finding({
          id: `lighthouse:${categoryId}:${route}`,
          title: `Lighthouse ${categoryId} score is below the quality gate`,
          description: `${route} scored ${score}/100; the required minimum is ${threshold}.`,
          severity: score < threshold - 20 ? 'high' : 'medium',
          category,
          confidence: 'high',
          source: 'lighthouse',
          ...(reportPath ? { evidence: reportPath } : {}),
          remediation: `Address the highest-impact failed ${categoryId} audits and add a performance budget to CI.`,
          repairable: true,
          metadata: { route, score, threshold },
        }));
      }
    }
  } catch (error) {
    findings.push(finding({
      id: 'lighthouse-unavailable',
      title: 'Lighthouse audit could not run',
      description: error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error),
      severity: context.config.profile === 'god' ? 'high' : 'low',
      category: 'operations',
      confidence: 'high',
      source: 'lighthouse',
      remediation: 'Install the Playwright Chromium browser and rerun the web quality gate.',
      repairable: false,
    }));
  } finally {
    chrome?.kill();
  }
  return findings;
}

async function axeFindings(page: Page, route: string, viewport: string, axePath: string, standard: string, includeNodeEvidence: boolean): Promise<Finding[]> {
  await page.addScriptTag({ path: axePath });
  const violations = await page.evaluate(async ({ tags, revealNodes }) => {
    const axe = (globalThis as unknown as { axe: { run: (options: unknown) => Promise<{ violations: AxeViolation[] }> } }).axe;
    const report = await axe.run({ runOnly: { type: 'tag', values: tags } });
    if (revealNodes) return report.violations;
    return report.violations.map((violation) => ({
      ...violation,
      nodes: violation.nodes.map((node) => ({ html: '', target: node.target })),
    }));
  }, { tags: ['wcag2a', standard], revealNodes: includeNodeEvidence }) as AxeViolation[];
  return violations.map((violation) => finding({
    id: `axe:${violation.id}:${route}:${viewport}`,
    title: violation.help,
    description: `${violation.description} ${violation.nodes.length} affected node${violation.nodes.length === 1 ? '' : 's'}.`,
    severity: impactSeverity(violation.impact),
    category: 'accessibility',
    confidence: 'high',
    source: 'axe-core',
    evidence: includeNodeEvidence
      ? violation.nodes.slice(0, 3).map((node) => `${node.target.join(' ')}: ${node.failureSummary ?? node.html}`).join('\n').slice(0, 2_000)
      : '[node content withheld by strict privacy mode]',
    remediation: `Follow the axe guidance for ${violation.id} and add a regression assertion.`,
    standards: violation.tags.filter((tag) => tag.startsWith('wcag')),
    helpUrl: violation.helpUrl,
    repairable: true,
    metadata: { route, viewport, affectedNodes: violation.nodes.length },
  }));
}

async function compareScreenshot(actualPath: string, baselinePath: string, diffPath: string): Promise<number> {
  const [actual, baseline] = await Promise.all([readFile(actualPath), readFile(baselinePath)]);
  const actualPng = PNG.sync.read(actual);
  const baselinePng = PNG.sync.read(baseline);
  if (actualPng.width !== baselinePng.width || actualPng.height !== baselinePng.height) return 1;
  const diff = new PNG({ width: actualPng.width, height: actualPng.height });
  const mismatched = pixelmatch(actualPng.data, baselinePng.data, diff.data, actualPng.width, actualPng.height, {
    threshold: 0.15,
    includeAA: false,
  });
  await writeFile(diffPath, PNG.sync.write(diff));
  return mismatched / (actualPng.width * actualPng.height);
}

function normalizeRoute(candidate: string, baseUrl: string, stripQuery = false): string | undefined {
  try {
    const url = new URL(candidate, baseUrl);
    const base = new URL(baseUrl);
    if (url.origin !== base.origin) return undefined;
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (/\b(logout|signout|delete|remove|destroy|unsubscribe)\b/i.test(url.pathname)) return undefined;
    url.hash = '';
    if (stripQuery) url.search = '';
    return url.href;
  } catch {
    return undefined;
  }
}

async function runPageAudit(
  page: Page,
  context: CheckContext,
  browserName: string,
  route: string,
  viewport: { name: string; width: number; height: number },
  axePath: string,
  findings: Finding[],
  artifacts: string[],
): Promise<string[]> {
  const consoleErrors = new Set<string>();
  const pageErrors = new Set<string>();
  const responseErrors = new Set<string>();
  page.on('console', (message) => {
    if (message.type() === 'error') consoleErrors.add(context.config.privacy.mode === 'strict' ? '[console error content withheld]' : message.text().slice(0, 500));
  });
  page.on('pageerror', (error) => pageErrors.add(context.config.privacy.mode === 'strict' ? '[runtime error content withheld]' : error.message.slice(0, 500)));
  page.on('response', (response) => {
    if (response.status() >= 400) responseErrors.add(context.config.privacy.mode === 'strict' ? String(response.status()) : `${response.status()} ${response.url()}`.slice(0, 700));
  });

  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  const response = await page.goto(route, { waitUntil: 'networkidle', timeout: 45_000 });
  if (!response || response.status() >= 400) {
    findings.push(finding({
      id: `web-navigation:${browserName}:${route}`,
      title: 'Route failed to load',
      description: `${route} returned ${response?.status() ?? 'no HTTP response'} in ${browserName}.`,
      severity: response?.status() && response.status() >= 500 ? 'high' : 'medium',
      category: 'ui',
      confidence: 'high',
      source: 'playwright',
      remediation: 'Repair routing or server behavior and add a browser regression test.',
      repairable: true,
    }));
    return [];
  }
  await page.waitForTimeout(300);
  const includeContentEvidence = context.config.privacy.mode !== 'strict' && !context.config.privacy.redactEvidence;
  const heuristics = await collectHeuristics(page, includeContentEvidence);
  findings.push(...heuristicFindings(route, `${browserName}/${viewport.name}`, heuristics));
  findings.push(...await axeFindings(page, route, `${browserName}/${viewport.name}`, axePath, context.config.web.accessibilityStandard, includeContentEvidence));

  await page.keyboard.press('Tab');
  const hasKeyboardFocus = await page.evaluate(() => document.activeElement !== document.body && document.activeElement !== document.documentElement);
  if (!hasKeyboardFocus) {
    findings.push(finding({
      id: `keyboard-focus:${browserName}:${route}:${viewport.name}`,
      title: 'Keyboard focus did not enter the page',
      description: 'Pressing Tab did not move focus to an interactive element.',
      severity: 'high',
      category: 'accessibility',
      confidence: 'medium',
      source: 'playwright',
      evidence: `${route} at ${browserName}/${viewport.name}`,
      remediation: 'Use native interactive elements, remove invalid negative tabindex values, and provide visible focus styles.',
      standards: ['WCAG 2.2 2.1.1', 'WCAG 2.2 2.4.7'],
      repairable: true,
    }));
  }

  for (const [kind, messages, severity] of [
    ['console', consoleErrors, 'medium'],
    ['runtime', pageErrors, 'high'],
    ['network', responseErrors, 'medium'],
  ] as const) {
    if (messages.size === 0) continue;
    findings.push(finding({
      id: `browser-${kind}:${browserName}:${route}:${viewport.name}`,
      title: `Browser ${kind} errors detected`,
      description: `${messages.size} ${kind} error${messages.size === 1 ? '' : 's'} occurred while loading or interacting with this route.`,
      severity,
      category: kind === 'network' ? 'performance' : 'ui',
      confidence: 'high',
      source: 'playwright',
      evidence: [...messages].slice(0, 8).join('\n'),
      remediation: 'Fix the underlying error and add a browser test that fails on unexpected console, runtime and network errors.',
      repairable: true,
      metadata: { route, viewport: viewport.name, browser: browserName },
    }));
  }

  if (context.config.privacy.captureScreenshots) {
    const screenshotName = `${safeName(route)}--${browserName}--${viewport.name}.png`;
    const screenshotPath = path.join(context.artifactsDirectory, 'screenshots', screenshotName);
    await mkdir(path.dirname(screenshotPath), { recursive: true });
    await page.screenshot({ path: screenshotPath, fullPage: true, animations: 'disabled' });
    artifacts.push(screenshotPath);

    if (context.config.web.visualRegression && browserName === 'chromium') {
    const baselinePath = path.join(context.config.root, '.argus', 'baselines', screenshotName);
    if (!await exists(baselinePath) || context.config.web.updateSnapshots) {
      await mkdir(path.dirname(baselinePath), { recursive: true });
      await copyFile(screenshotPath, baselinePath);
      if (!context.config.web.updateSnapshots) {
        findings.push(finding({
          id: `visual-baseline:${route}:${viewport.name}`,
          title: 'Visual baseline was created',
          description: 'No prior screenshot existed, so this run establishes a baseline rather than detecting a regression.',
          severity: 'info',
          category: 'ui',
          confidence: 'high',
          source: 'argus-visual',
          evidence: baselinePath,
          remediation: 'Review and persist the approved baseline before relying on visual regression gates.',
          repairable: false,
        }));
      }
    } else {
      const diffPath = path.join(context.artifactsDirectory, 'visual-diffs', screenshotName);
      await mkdir(path.dirname(diffPath), { recursive: true });
      const ratio = await compareScreenshot(screenshotPath, baselinePath, diffPath);
      if (ratio > 0.002) {
        artifacts.push(diffPath);
        findings.push(finding({
          id: `visual-regression:${route}:${viewport.name}`,
          title: 'Visual regression detected',
          description: `${(ratio * 100).toFixed(2)}% of pixels differ from the approved baseline.`,
          severity: ratio > 0.05 ? 'high' : 'medium',
          category: 'ui',
          confidence: 'high',
          source: 'argus-visual',
          evidence: diffPath,
          remediation: 'Inspect the actual, baseline and diff images. Approve only intentional changes.',
          repairable: true,
          metadata: { mismatchRatio: ratio, route, viewport: viewport.name },
        }));
      }
    }
    }
  }

  const links = await page.locator('a[href]').evaluateAll((anchors) => anchors.map((anchor) => (anchor as HTMLAnchorElement).href));
  return links
    .map((link) => normalizeRoute(link, context.config.web.baseUrl, context.config.privacy.mode === 'strict'))
    .filter((link): link is string => Boolean(link));
}

export async function webExperienceCheck(context: CheckContext): Promise<CheckResult> {
  const started = new Date();
  const enabled = context.config.web.enabled === true || (context.config.web.enabled === 'auto' && context.discovery.hasWebApp);
  if (!enabled) return skipped('web-experience', 'Cross-browser UI, UX and accessibility', started, 'No web application was discovered or web checks are disabled.', false);

  const server = await ensureServer(context);
  if (!await isReachable(context.config.web.baseUrl)) {
    return result('web-experience', 'Cross-browser UI, UX and accessibility', started, [], {
      status: 'error',
      required: true,
      summary: `The web application is not reachable at ${context.config.web.baseUrl}. Configure web.startCommand or start it before Argus.`,
    });
  }

  const findings: Finding[] = [];
  const artifacts: string[] = [];
  const auditedRoutes = new Set<string>();
  const browserTypes: Record<'chromium' | 'firefox' | 'webkit', BrowserType> = { chromium, firefox, webkit };
  const axePath = path.resolve(context.config.root, 'node_modules', 'axe-core', 'axe.min.js');
  const fallbackAxePath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../../node_modules/axe-core/axe.min.js');
  const resolvedAxePath = await exists(axePath) ? axePath : fallbackAxePath;

  try {
    for (const browserName of context.config.web.browsers) {
      let browser: Browser;
      try {
        browser = await browserTypes[browserName].launch({ headless: true });
      } catch (error) {
        findings.push(finding({
          id: `browser-unavailable:${browserName}`,
          title: `${browserName} browser is unavailable`,
          description: error instanceof Error ? (error.message.split('\n')[0] ?? error.message) : String(error),
          severity: context.config.profile === 'god' ? 'high' : 'low',
          category: 'operations',
          confidence: 'high',
          source: 'playwright',
          remediation: 'Run npm run setup:browsers before executing cross-browser QA.',
          repairable: false,
        }));
        continue;
      }
      try {
        const contextBrowser = await browser.newContext({
          colorScheme: 'light',
          reducedMotion: 'reduce',
          locale: 'en-US',
          timezoneId: 'UTC',
          serviceWorkers: 'block',
        });
        if (context.config.privacy.mode === 'strict' && !context.config.privacy.allowExternalNetwork) {
          const allowedOrigins = new Set([
            new URL(context.config.web.baseUrl).origin,
            ...context.config.privacy.allowedOrigins.map((origin) => new URL(origin).origin),
          ]);
          await contextBrowser.route('**/*', async (route) => {
            const requestUrl = route.request().url();
            if (/^(?:data|blob|about):/i.test(requestUrl)) {
              await route.continue();
              return;
            }
            try {
              if (allowedOrigins.has(new URL(requestUrl).origin)) await route.continue();
              else await route.abort('blockedbyclient');
            } catch {
              await route.abort('blockedbyclient');
            }
          });
        }
        const queue = [context.config.web.baseUrl];
        const visited = new Set<string>();
        while (queue.length > 0 && visited.size < context.config.web.routeLimit) {
          const route = queue.shift();
          if (!route || visited.has(route)) continue;
          visited.add(route);
          auditedRoutes.add(route);
          for (const viewport of context.config.web.viewports) {
            const page = await contextBrowser.newPage();
            try {
              const links = await runPageAudit(page, context, browserName, route, viewport, resolvedAxePath, findings, artifacts);
              if (browserName === 'chromium' && viewport === context.config.web.viewports[0]) {
                for (const link of links) if (!visited.has(link) && !queue.includes(link)) queue.push(link);
              }
            } catch (error) {
              findings.push(finding({
                id: `browser-audit-error:${browserName}:${route}:${viewport.name}`,
                title: 'Browser audit could not complete',
                description: error instanceof Error ? error.message : String(error),
                severity: 'high',
                category: 'operations',
                confidence: 'high',
                source: 'playwright',
                evidence: `${browserName}/${viewport.name} ${route}`,
                remediation: 'Reproduce with Playwright tracing and repair the unstable route or QA configuration.',
                repairable: false,
              }));
            } finally {
              await page.close();
            }
          }
        }
        await contextBrowser.close();
      } finally {
        await browser.close();
      }
    }
    findings.push(...await lighthouseFindings(context, [...auditedRoutes], artifacts));
  } finally {
    if (server.owned) server.process?.kill('SIGTERM');
  }

  return result('web-experience', 'Cross-browser UI, UX and accessibility', started, findings, {
    status: findings.some((item) => ['blocker', 'critical', 'high'].includes(item.severity)) ? 'failed' : 'passed',
    summary: `Completed browser audits with ${findings.length} findings and ${artifacts.length} evidence artifacts.`,
    artifacts,
  });
}
