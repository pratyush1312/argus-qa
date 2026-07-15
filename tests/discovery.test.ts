import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { describe, expect, it } from 'vitest';
import { discoverStack } from '../src/core/discovery.js';

describe('discoverStack', () => {
  it('detects a TypeScript React project and native scripts', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-discovery-'));
    await mkdir(path.join(root, 'src'));
    await mkdir(path.join(root, 'tests'));
    await mkdir(path.join(root, '.github', 'workflows'), { recursive: true });
    await writeFile(path.join(root, 'package.json'), JSON.stringify({
      scripts: { dev: 'vite', lint: 'eslint .', test: 'vitest', build: 'vite build', typecheck: 'tsc --noEmit' },
      dependencies: { react: '19.0.0' },
    }));
    await writeFile(path.join(root, 'package-lock.json'), '{}');
    await writeFile(path.join(root, 'src', 'App.tsx'), 'export const App = () => <main>Hello</main>;');
    await writeFile(path.join(root, 'tests', 'App.test.ts'), 'test("app", () => {});');
    await writeFile(path.join(root, '.github', 'workflows', 'ci.yml'), 'name: CI');
    const discovery = await discoverStack(root);
    expect(discovery.languages).toContain('TypeScript');
    expect(discovery.frameworks).toContain('React');
    expect(discovery.packageManager).toBe('npm');
    expect(discovery.commands.test).toBe('npm run test');
    expect(discovery.webStartCommand).toBe('npm run dev');
    expect(discovery.hasWebApp).toBe(true);
    expect(discovery.ciProviders).toEqual(['GitHub Actions']);
  });

  it('detects polyglot test commands', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'argus-discovery-'));
    await writeFile(path.join(root, 'go.mod'), 'module example.com/test\n');
    await writeFile(path.join(root, 'main.go'), 'package main');
    const discovery = await discoverStack(root);
    expect(discovery.languages).toEqual(['Go']);
    expect(discovery.commands.test).toBe('go test ./...');
    expect(discovery.commands.build).toBe('go build ./...');
  });
});
