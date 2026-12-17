#!/usr/bin/env node
/**
 * Standalone Plytix REST fallback for Codex. Node 22+.
 * Usage: node --env-file=.env scripts/plytix-api.mjs GET /api/v1/attributes/product/ID
 *        node --env-file=.env scripts/plytix-api.mjs POST /api/v1/products/search '{"filters":[],"pagination":{"page":1,"page_size":25}}'
 * API permissions are controlled by Plytix credentials; follow Codex user-approval instructions.
 */
const [methodRaw, path, bodyRaw] = process.argv.slice(2);
const method = (methodRaw || '').toUpperCase();
const allowed = new Set(['GET','POST','PATCH','PUT','DELETE']);
if (!allowed.has(method) || !path?.startsWith('/api/v1/') || path.includes('..') || path.includes('?') || path.includes('#') || !/^\/api\/v1\/[A-Za-z0-9_/-]+$/.test(path)) {
  console.error('Usage: METHOD /api/v1/resource/path [JSON_BODY]'); process.exit(2);
}
const key = process.env.PLYTIX_API_KEY, password = process.env.PLYTIX_API_PASSWORD;
if (!key || !password) { console.error('Missing PLYTIX_API_KEY or PLYTIX_API_PASSWORD in environment.'); process.exit(2); }
let payload;
if (bodyRaw !== undefined) {
  try { payload = JSON.parse(bodyRaw); } catch { console.error('Body must be valid JSON.'); process.exit(2); }
}
if (['POST','PATCH','PUT'].includes(method) && payload === undefined) {
  console.error('This method requires a JSON body.'); process.exit(2);
}
async function call(url, init) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(20000), redirect:'error' });
  const raw = await response.text();
  let json;
  try { json = JSON.parse(raw); } catch { json = null; }
  if (!response.ok) throw new Error('Plytix request failed (HTTP ' + response.status + ')' + (json?.error?.msg ? ': ' + String(json.error.msg).slice(0,180) : ''));
  return json ?? { status: response.status };
}
try {
  const auth = await call('https://auth.plytix.com/auth/api/get-token', {
    method:'POST', headers:{'Content-Type':'application/json','Accept':'application/json'},
    body:JSON.stringify({api_key:key,api_password:password})
  });
  const token = auth?.data?.[0]?.access_token;
  if (!token) throw new Error('Authentication succeeded but returned no access token');
  const result = await call('https://pim.plytix.com' + path, {
    method, headers:{Authorization:'Bearer '+token,'Content-Type':'application/json','Accept':'application/json'},
    ...(payload === undefined ? {} : {body:JSON.stringify(payload)})
  });
  process.stdout.write(JSON.stringify(result,null,2)+'\n');
} catch (e) {
  console.error(e instanceof Error ? e.message : 'Plytix request failed');
  process.exitCode = 1;
}
