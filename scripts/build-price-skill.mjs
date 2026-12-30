// Build a movable offline skill. No marketplace, credential, or MCP server installation.
import { build } from 'esbuild';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const repo = fileURLToPath(new URL('../',import.meta.url));
const src = join(repo,'skills/plytix-price-review');
const out = join(repo,'build/plytix-price-review');
for (const name of ['SKILL.md','agents/openai.yaml','references/reader.md','references/quotes.md',
  'review.html','scripts/collect.mjs']) {
  await mkdir(dirname(join(out,name)),{recursive:true});
  await copyFile(join(src,name),join(out,name));
}
const licenses = await Promise.all(['LICENSE','node_modules/zod/LICENSE'].map(file=>readFile(join(repo,file),'utf8')));
await writeFile(join(out,'LICENSE'),licenses.join('\n\nZod\n\n'));
const result = await build({
  entryPoints:[join(src,'scripts/review.mjs')],outfile:join(out,'scripts/review.mjs'),
  bundle:true,platform:'node',target:'node22',format:'esm',metafile:true,write:false
});
for (const file of Object.values(result.metafile.outputs))
  for (const dep of file.imports)
    if (!/^node:(fs\/promises|os|path|crypto|util)$/.test(dep.path))
      throw new Error('Unexpected runtime dependency: '+dep.path);
await writeFile(result.outputFiles[0].path,result.outputFiles[0].contents);
console.log('Built build/plytix-price-review. Copy this directory only. Keep knowledge separate.');
