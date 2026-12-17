#!/usr/bin/env node
/**
 * Standalone Plytix REST fallback for Codex. Node 22+.
 * Usage: node scripts/plytix-api.mjs --check
 *        node scripts/plytix-api.mjs GET /api/v1/attributes/product/ID
 *        node scripts/plytix-api.mjs POST /api/v1/products/search '{"filters":[],"pagination":{"page":1,"page_size":25}}'
 * API permissions are controlled by Plytix credentials; follow Codex user-approval instructions.
 */
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// Use one complete direct pair. Never load the server's .env or combine sources.
function directCredentials() {
  let source = process.env;
  if (source.PLYTIX_DIRECT_API_KEY === undefined && source.PLYTIX_DIRECT_API_PASSWORD === undefined) {
    try {
      source = parseEnv(readFileSync(new URL('../.env.direct', import.meta.url), 'utf8'));
    } catch {
      console.error('Cannot load .env.direct. Configure the separate direct API credentials.');
      process.exit(2);
    }
  }
  const { PLYTIX_DIRECT_API_KEY: key, PLYTIX_DIRECT_API_PASSWORD: password } = source;
  if (!key?.trim() || !password?.trim()) {
    console.error('Set both PLYTIX_DIRECT_API_KEY and PLYTIX_DIRECT_API_PASSWORD in the same source.');
    process.exit(2);
  }
  return { key, password };
}

const [methodRaw, path, bodyRaw] = process.argv.slice(2);
if (methodRaw === '--check' && process.argv.length === 3) {
  directCredentials();
  console.log('Direct API credentials are configured. No network request was made.');
  process.exit(0);
}
const method = (methodRaw || '').toUpperCase();
const allowed = new Set(['GET','POST','PATCH','PUT','DELETE']);
if (!allowed.has(method) || !path?.startsWith('/api/v1/') || path.includes('..') || path.includes('?') || path.includes('#') || !/^\/api\/v1\/[A-Za-z0-9_/-]+$/.test(path)) {
  console.error('Usage: --check | METHOD /api/v1/resource/path [JSON_BODY]'); process.exit(2);
}
let payload;
if (bodyRaw !== undefined) {
  try { payload = JSON.parse(bodyRaw); } catch { console.error('Body must be valid JSON.'); process.exit(2); }
}
if (['POST','PATCH','PUT'].includes(method) && payload === undefined) {
  console.error('This method requires a JSON body.'); process.exit(2);
}
const { key, password } = directCredentials();

class RequestError extends Error {}
async function call(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20000), redirect:'error' });
  // A remote error body can echo part of the authentication request.
  if (!response.ok) throw new RequestError('Plytix request failed (HTTP ' + response.status + ')');
  const raw = await response.text();
  let json;
  try { json = JSON.parse(raw); } catch { json = null; }
  return json ?? { status: response.status };
}
try {
  const auth = await call('https://auth.plytix.com/auth/api/get-token', {
    method:'POST', headers:{'Content-Type':'application/json','Accept':'application/json'},
    body:JSON.stringify({api_key:key,api_password:password})
  });
  const token = auth?.data?.[0]?.access_token;
  if (!token) throw new RequestError('Authentication succeeded but returned no access token');
  const result = await call('https://pim.plytix.com' + path, {
    method, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Accept':'application/json'},
    ...(payload === undefined ? {} : {body:JSON.stringify(payload)})
  });
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
} catch (e) {
  console.error(e instanceof RequestError ? e.message : 'Plytix request failed');
  process.exitCode = 1;
}
