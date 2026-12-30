import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { basename, join } from 'node:path';
import { homedir } from 'node:os';
import { checkDraft, counts, hash, knowledgeInfo, render, review } from './engine.mjs';

const load = async path => JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/,''));
const usage = `Offline Plytix price review
  --guidance [--knowledge FILE]
  --source FILE --catalog FILE --quotes FILE --out NEW_DIRECTORY [--knowledge FILE]
  --report FILE --decisions FILE
Drafts only. No credential, service or apply command.`;
async function main() {
  const {values:v} = parseArgs({options:{
    ...Object.fromEntries(['source','catalog','quotes','knowledge','out','report','decisions'].map(k=>[k,{type:'string'}])),
    guidance:{type:'boolean'},help:{type:'boolean'}
  }});
  if (v.help) return console.log(usage);
  if (v.report || v.decisions) {
    if (!v.report || !v.decisions || Object.keys(v).length !== 2) throw new Error(usage);
    return console.log(JSON.stringify(checkDraft(await load(v.report),await load(v.decisions))));
  }
  if (!v.guidance && !(v.catalog && v.quotes && v.source && v.out)) throw new Error(usage);
  const dataHome = join(process.env.CODEX_HOME || join(homedir(),'.codex'),'plytix-price-review');
  const knowledge = await load(v.knowledge || join(dataHome,'organization-knowledge.json'));
  if (v.guidance) return console.log(JSON.stringify(knowledgeInfo(knowledge),null,2));
  const source = {name:basename(v.source),sha256:hash(await readFile(v.source))};
  const report = review(await load(v.catalog),await load(v.quotes),source,knowledge);
  const html = render(report,await readFile(new URL('../review.html',import.meta.url),'utf8'));
  await mkdir(v.out,{mode:0o700});
  for (const [file,content] of [['review.json',JSON.stringify(report,null,2)],['review.html',html]])
    await writeFile(join(v.out,file),content,{flag:'wx',mode:0o600});
  console.log(JSON.stringify({reportId:report.id,products:report.productCount,counts:counts(report.lines,'status'),executable:false}));
}
main().catch(error=>{
  if (error.name === 'ZodError') console.error('Invalid evidence or draft',error.issues.slice(0,5).map(i=>i.path.join('.')));
  else if (error instanceof SyntaxError) console.error('Invalid JSON input');
  else console.error(error.code || error.message);
  process.exitCode=1;
});
