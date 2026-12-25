import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fg from 'fast-glob';
import type { StackDiscovery } from './types.js';

const ignored = [
  '**/.git/**', '**/node_modules/**', '**/vendor/**', '**/.venv/**', '**/venv/**',
  '**/dist/**', '**/build/**', '**/coverage/**', '**/.next/**', '**/.nuxt/**',
  '**/.argus/**', '**/target/**', '**/bin/**', '**/obj/**',
];

interface PackageJson {
  scripts?: Record<string, string>;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

async function readJson<T>(file: string): Promise<T | undefined> {
  try {
    return JSON.parse(await readFile(file, 'utf8')) as T;
  } catch {
    return undefined;
  }
}

async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, 'utf8');
  } catch {
    return '';
  }
}

function inferPackageManager(files: Set<string>): StackDiscovery['packageManager'] {
  if (files.has('pnpm-lock.yaml')) return 'pnpm';
  if (files.has('yarn.lock')) return 'yarn';
  if (files.has('bun.lock') || files.has('bun.lockb')) return 'bun';
  if (files.has('package-lock.json') || files.has('package.json')) return 'npm';
  return undefined;
}

function scriptCommand(manager: NonNullable<StackDiscovery['packageManager']>, script: string): string {
  if (manager === 'npm') return `npm run ${script}`;
  if (manager === 'yarn') return `yarn ${script}`;
  if (manager === 'pnpm') return `pnpm ${script}`;
  return `bun run ${script}`;
}

function selectScript(scripts: Record<string, string>, candidates: string[]): string | undefined {
  return candidates.find((candidate) => scripts[candidate] !== undefined);
}

function detectFrameworks(dependencies: Record<string, string>): string[] {
  const map: Record<string, string> = {
    next: 'Next.js', react: 'React', vue: 'Vue', nuxt: 'Nuxt', svelte: 'Svelte',
    '@sveltejs/kit': 'SvelteKit', angular: 'Angular', '@angular/core': 'Angular',
    express: 'Express', fastify: 'Fastify', hono: 'Hono', nestjs: 'NestJS',
    '@nestjs/core': 'NestJS', remix: 'Remix', '@remix-run/react': 'Remix',
  };
  return [...new Set(Object.entries(map)
    .filter(([dependency]) => dependencies[dependency] !== undefined)
    .map(([, framework]) => framework))];
}

export async function discoverStack(root: string, additionalIgnoreGlobs: string[] = []): Promise<StackDiscovery> {
  const files = await fg(['**/*', '**/.*'], {
    cwd: root,
    onlyFiles: true,
    dot: true,
    ignore: [...ignored, ...additionalIgnoreGlobs],
    followSymbolicLinks: false,
  });
  const fileSet = new Set(files);
  const languages = new Set<string>();
  const frameworks = new Set<string>();
  const manifests: string[] = [];
  const commands: Record<string, string> = {};
  let webBaseUrl: string | undefined;
  const packageManager = inferPackageManager(fileSet);

  const extensions: Record<string, string> = {
    '.ts': 'TypeScript', '.tsx': 'TypeScript', '.js': 'JavaScript', '.jsx': 'JavaScript',
    '.py': 'Python', '.go': 'Go', '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin',
    '.rb': 'Ruby', '.php': 'PHP', '.cs': 'C#', '.swift': 'Swift', '.dart': 'Dart',
  };
  for (const file of files) {
    const language = extensions[path.extname(file).toLowerCase()];
    if (language) languages.add(language);
  }

  const packageJsonPath = path.join(root, 'package.json');
  const packageJson = fileSet.has('package.json') ? await readJson<PackageJson>(packageJsonPath) : undefined;
  if (packageJson) {
    manifests.push('package.json');
    const scripts = packageJson.scripts ?? {};
    const manager = packageManager ?? 'npm';
    const selections: Record<string, string[]> = {
      lint: ['lint'],
      typecheck: ['typecheck', 'type-check', 'check:types'],
      test: ['test:ci', 'test'],
      coverage: ['test:coverage', 'coverage'],
      build: ['build'],
    };
    for (const [name, candidates] of Object.entries(selections)) {
      const selected = selectScript(scripts, candidates);
      if (selected) commands[name] = scriptCommand(manager, selected);
    }
    const dependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
    for (const framework of detectFrameworks(dependencies)) frameworks.add(framework);
    const startScript = selectScript(scripts, ['dev', 'start', 'serve', 'preview']);
    if (startScript) commands.start = scriptCommand(manager, startScript);
  }

  if (fileSet.has('pyproject.toml') || fileSet.has('requirements.txt')) {
    const pythonManifest = fileSet.has('pyproject.toml') ? 'pyproject.toml' : 'requirements.txt';
    manifests.push(pythonManifest);
    commands.test ??= 'python -m pytest';
    if (fileSet.has('pyproject.toml')) {
      commands.lint ??= 'ruff check .';
      commands.typecheck ??= 'mypy .';
    }
    const dependencyText = await readText(path.join(root, pythonManifest));
    const appPy = fileSet.has('app.py') ? await readText(path.join(root, 'app.py')) : '';
    if (/(^|[\s"'])dash(?:[<=>~!\s"']|\[|$)/im.test(dependencyText) || /(?:from|import)\s+dash\b/.test(appPy)) {
      frameworks.add('Plotly Dash');
      if (fileSet.has('app.py')) commands.start ??= 'python app.py';
      webBaseUrl = 'http://127.0.0.1:8050';
    }
    if (/(^|[\s"'])streamlit(?:[<=>~!\s"']|\[|$)/im.test(dependencyText)) {
      frameworks.add('Streamlit');
      if (fileSet.has('app.py')) commands.start ??= 'streamlit run app.py';
      webBaseUrl = 'http://127.0.0.1:8501';
    }
    if (/(^|[\s"'])fastapi(?:[<=>~!\s"']|\[|$)/im.test(dependencyText)) {
      frameworks.add('FastAPI');
      webBaseUrl ??= 'http://127.0.0.1:8000';
    }
    if (/(^|[\s"'])flask(?:[<=>~!\s"']|\[|$)/im.test(dependencyText)) {
      frameworks.add('Flask');
      webBaseUrl ??= 'http://127.0.0.1:5000';
    }
    if (/(^|[\s"'])django(?:[<=>~!\s"']|\[|$)/im.test(dependencyText)) {
      frameworks.add('Django');
      webBaseUrl ??= 'http://127.0.0.1:8000';
    }
  }
  if (fileSet.has('go.mod')) {
    manifests.push('go.mod');
    commands.test ??= 'go test ./...';
    commands.build ??= 'go build ./...';
  }
  if (fileSet.has('Cargo.toml')) {
    manifests.push('Cargo.toml');
    commands.test ??= 'cargo test --all-targets --all-features';
    commands.lint ??= 'cargo clippy --all-targets --all-features -- -D warnings';
    commands.build ??= 'cargo build --all-targets --all-features';
  }
  if (fileSet.has('pom.xml')) {
    manifests.push('pom.xml');
    commands.test ??= 'mvn test';
    commands.build ??= 'mvn verify -DskipTests';
  }
  if (fileSet.has('build.gradle') || fileSet.has('build.gradle.kts')) {
    manifests.push(fileSet.has('build.gradle') ? 'build.gradle' : 'build.gradle.kts');
    commands.test ??= './gradlew test';
    commands.build ??= './gradlew build -x test';
  }

  const testFiles: string[] = [];
  const sourceFiles: string[] = [];
  for (const file of files) {
    const name = path.posix.basename(file);
    if (/(^|\/)(__tests__\/|tests?\/|.*\.(test|spec)\.)/i.test(file)
      || name.endsWith('_test.go')
      || name.endsWith('_test.py')
      || (name.startsWith('test_') && name.endsWith('.py'))) {
      testFiles.push(file);
    } else if (extensions[path.extname(name).toLowerCase()] !== undefined) {
      sourceFiles.push(file);
    }
  }
  const apiSpecifications = files.filter((file) => /(^|\/)(openapi|swagger)(\.[\w-]+)?\.(ya?ml|json)$/i.test(file));
  const ciProviders: string[] = [];
  if (files.some((file) => file.startsWith('.github/workflows/'))) ciProviders.push('GitHub Actions');
  if (fileSet.has('.gitlab-ci.yml')) ciProviders.push('GitLab CI');
  if (fileSet.has('Jenkinsfile')) ciProviders.push('Jenkins');
  if (fileSet.has('azure-pipelines.yml')) ciProviders.push('Azure Pipelines');

  const webFrameworks = new Set([
    'Next.js', 'React', 'Vue', 'Nuxt', 'Svelte', 'SvelteKit', 'Angular', 'Remix',
    'Plotly Dash', 'Streamlit', 'FastAPI', 'Flask', 'Django',
  ]);
  const hasWebApp = [...frameworks].some((framework) => webFrameworks.has(framework))
    || files.some((file) => /(^|\/)index\.html$/i.test(file));

  return {
    root,
    languages: [...languages].sort(),
    frameworks: [...frameworks].sort(),
    ...(packageManager ? { packageManager } : {}),
    commands,
    hasWebApp,
    ...(commands.start ? { webStartCommand: commands.start } : {}),
    ...(webBaseUrl ? { webBaseUrl } : {}),
    apiSpecifications,
    testFiles,
    sourceFiles,
    manifests,
    ciProviders,
  };
}

export const discoveryIgnoreGlobs = ignored;
