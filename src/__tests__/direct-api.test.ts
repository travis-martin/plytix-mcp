import { spawnSync } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';

let root: string;
const pair = 'PLYTIX_DIRECT_API_KEY=fixture-direct\nPLYTIX_DIRECT_API_PASSWORD=fixture-pass\n';
const get = ['GET', '/api/v1/products/test'];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'direct-api-'));
  await mkdir(join(root, 'scripts'));
  await copyFile('scripts/plytix-api.mjs', join(root, 'scripts/plytix-api.mjs'));
  await writeFile(join(root, '.env'), 'PLYTIX_API_KEY=fixture-server\nPLYTIX_API_PASSWORD=fixture-server-pass\n');
});
afterEach(async () => { await rm(root, { recursive: true, force: true }); });

function run(args: string[], env: Record<string, string> = {}, mock = 'process.exit(99)') {
  // Install a fetch stub before the CLI can do anything, including in negative tests.
  const preload = 'globalThis.fetch = async (url, init) => { ' + mock + ' };';
  const result = spawnSync(process.execPath, [
    '--import', 'data:text/javascript,' + encodeURIComponent(preload), 'plytix-api.mjs', ...args,
  ], {
    cwd: join(root, 'scripts'), encoding: 'utf8', timeout: 5000, windowsHide: true,
    env: { SystemRoot: process.env.SystemRoot, PLYTIX_API_KEY: 'fixture-server', PLYTIX_API_PASSWORD: 'fixture-server-pass', ...env },
  });
  expect(result.error).toBeUndefined();
  expect(result.stdout + result.stderr).not.toContain('fixture-');
  return result;
}

it('refuses server credentials when the direct file is absent, empty or incomplete', async () => {
  expect(run(get).status).toBe(2);
  for (const contents of ['', 'PLYTIX_API_KEY=fixture-server\nPLYTIX_API_PASSWORD=fixture-server-pass', 'PLYTIX_DIRECT_API_KEY=fixture-direct\nPLYTIX_DIRECT_API_PASSWORD="   "']) {
    await writeFile(join(root, '.env.direct'), contents);
    expect(run(get).status).toBe(2);
  }
});

it('checks the dedicated file offline from another working directory', async () => {
  await writeFile(join(root, '.env.direct'), pair);
  const result = run(['--check']);
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('No network request');
  expect(run(['--check', 'extra']).status).toBe(2);
});

it('requires a complete direct environment pair without borrowing from the file', async () => {
  await writeFile(join(root, '.env.direct'), pair);
  expect(run(get, { PLYTIX_DIRECT_API_KEY: 'fixture-other' }).status).toBe(2);
  expect(run(get, { PLYTIX_DIRECT_API_PASSWORD: 'fixture-other' }).status).toBe(2);
  expect(run(['--check'], { PLYTIX_DIRECT_API_KEY: 'fixture-other', PLYTIX_DIRECT_API_PASSWORD: 'fixture-password' }).status).toBe(0);
});

it('uses only the direct pair for authentication and only its bearer token for GET', async () => {
  await writeFile(join(root, '.env.direct'), pair);
  const result = run(get, {}, `
    if (url === 'https://auth.plytix.com/auth/api/get-token' && init.method === 'POST') {
      const body = JSON.parse(init.body);
      if (body.api_key !== 'fixture-direct' || body.api_password !== 'fixture-pass') process.exit(98);
      return Response.json({ data: [{ access_token: 'fixture-token' }] });
    }
    if (url !== 'https://pim.plytix.com/api/v1/products/test' || init.method !== 'GET' ||
        init.headers.Authorization !== 'Bearer fixture-token' || init.body) process.exit(97);
    return Response.json({ ok: true });
  `);
  expect(result.status).toBe(0);
  expect(JSON.parse(result.stdout)).toEqual({ ok: true });
});

it('suppresses credential echoes in HTTP and transport errors', async () => {
  await writeFile(join(root, '.env.direct'), pair);
  const denied = run(get, {}, 'return Response.json({ error: { msg: init.body } }, { status: 401 });');
  expect(denied.status).toBe(1);
  expect(denied.stderr).toContain('HTTP 401');
  expect(run(get, {}, 'throw new Error(init.body);').status).toBe(1);
});
