// Post-install check for the private, machine-authenticated Cloud Run profile.
// Only MCP initialization, tool discovery and approval_capabilities are required.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { checkReleaseVersion } from './check-release-version.mjs';
import { remoteConnection } from './plugin-prepare-remote.mjs';

const repo = fileURLToPath(new URL('../', import.meta.url));
const source = join(repo, 'plugin/plytix-catalog');
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const sha256 = value => createHash('sha256').update(value).digest('hex');

// Recompute the build-auth-helper.mjs artifact identity pinned in the installed
// connection before importing code. Never execute the header command as a shell.
async function pinnedHeaders({ helper_path, env_file, machine_config }) {
  const directory = dirname(helper_path);
  assert.equal(basename(helper_path), 'cloud-run-headers.mjs');
  const files = {};
  for (const name of ['cloud-run-headers.mjs', 'windows-tpm-sign.ps1', 'LICENSE']) {
    const file = join(directory, name);
    assert((await lstat(file)).isFile());
    files[name] = sha256(await readFile(file));
  }
  const digest = sha256(JSON.stringify(files));
  assert.equal(basename(directory), digest);
  assert.deepEqual(await json(join(directory, 'manifest.json')), { version: 1, digest, files });
  const helper = await import(pathToFileURL(helper_path).href);
  return helper.produceHelperOutput(helper.parseHelperArgs(['--env-file', env_file, '--machine-config', machine_config]));
}

let stage = 'arguments (--connection-file PATH --plugin-root PATH)', client, transport;
try {
  const { values } = parseArgs({ options: { 'connection-file': { type: 'string' }, 'plugin-root': { type: 'string' } } });
  const installed = resolve(values['plugin-root']);
  const input = await json(values['connection-file']);
  stage = 'release version and installed profile';
  const version = checkReleaseVersion();
  const portable = await json(join(source, 'plugin.json'));
  const server = remoteConnection(input, repo);
  const url = new URL(server.url);
  assert(input.machine_config && input.helper_path && url.hostname.endsWith('.run.app') && !url.port && url.pathname === '/mcp');
  const digest = sha256(JSON.stringify({ server, portable })).slice(0, 12);
  const profile = version + '+remote.' + digest;
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  assert.equal(relative(join(home, 'plugins/cache/plytix-local/plytix-catalog', profile), installed), '');
  const market = join(repo, '.local/plugin-marketplace');
  const marketplace = await json(join(market, '.agents/plugins/marketplace.json'));
  const selected = './profiles/remote/' + profile + '/plytix-catalog';
  assert.equal(marketplace.name, 'plytix-local');
  assert.equal(marketplace.plugins.find(p => p.name === portable.name)?.source.path, selected);
  const prepared = join(market, selected);
  const native = await json(join(prepared, '.codex-plugin/plugin.json'));
  assert.equal(native.name, portable.name);
  assert.equal(native.version, profile);
  assert.equal(native.skills, './skills');
  assert.equal(native.mcpServers, './.mcp.json');
  assert.equal(native.interface.displayName, portable.extensions['com.openai'].interface.displayName);
  assert.deepEqual(await json(join(installed, '.codex-plugin/plugin.json')), native);
  const skills = (await readdir(join(source, 'skills'))).sort();
  for (const root of [prepared, installed]) {
    stage = 'exact private connection';
    assert.deepEqual(await json(join(root, '.mcp.json')), { mcpServers: { [portable.name]: server } });
    stage = 'packaged and installed skills';
    assert.deepEqual((await readdir(join(root, 'skills'))).sort(), skills);
    for (const name of skills) {
      const skill = join('skills', name, 'SKILL.md');
      assert((await readFile(join(source, skill))).equals(await readFile(join(root, skill))));
    }
  }

  stage = 'built tool policy';
  const { DEFAULT_TOOLS, READ_TOOLS, WRITE_TOOLS, KNOWLEDGE_WRITE_TOOLS } = await import('../dist/policy.js');
  stage = 'pinned machine authentication';
  const headers = await pinnedHeaders(input);
  stage = 'remote handshake and server version';
  client = new Client({ name: 'plytix-release-verifier', version });
  transport = new StreamableHTTPClientTransport(url, { requestInit: { headers, redirect: 'error' } });
  await client.connect(transport, { timeout: server.startup_timeout_sec * 1000 });
  assert.equal(client.getServerVersion()?.name, 'plytix-mcp');
  assert.equal(client.getServerVersion()?.version, version);

  stage = 'tool discovery and server allowlist';
  const tools = [], options = { timeout: server.tool_timeout_sec * 1000 };
  let cursor;
  do {
    const page = await client.listTools({ cursor }, options);
    assert(page.tools.length > 0);
    tools.push(...page.tools);
    assert(tools.length <= DEFAULT_TOOLS.size + WRITE_TOOLS.size + KNOWLEDGE_WRITE_TOOLS.size);
    cursor = page.nextCursor;
  } while (cursor);
  assert.equal(new Set(tools.map(t => t.name)).size, tools.length);
  assert(tools.some(t => t.name === 'approval_capabilities' && t.annotations?.readOnlyHint === true));
  for (const tool of tools) assert.equal(tool.annotations?.readOnlyHint, READ_TOOLS.has(tool.name));
  const policy = await client.callTool({ name: 'approval_capabilities', arguments: {} }, undefined, options);
  assert(!policy.isError && policy.structuredContent?.metadata?.status === 'ok');
  const { enabled_write_tools: writes, write_authorized } = policy.structuredContent.data;
  assert.equal(write_authorized, false);
  assert(Array.isArray(writes) && writes.every(name => WRITE_TOOLS.has(name) || KNOWLEDGE_WRITE_TOOLS.has(name)));
  assert.deepEqual(tools.map(t => t.name).sort(), [...DEFAULT_TOOLS, ...writes].sort());
  console.log(JSON.stringify({ version, profile, skills: skills.length, tools: tools.length, enabled_writes: writes.length, verified: true }));
} catch {
  console.error('Remote release verification failed at ' + stage + '. No credentials or tool payloads logged.');
  process.exitCode = 1;
} finally {
  await transport?.terminateSession().catch(() => {});
  await client?.close().catch(() => {});
}
