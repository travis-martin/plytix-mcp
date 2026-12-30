// Local review only. All inputs are evidence, never tool calls or executable code.
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { calculateWithTrace, withinChangeLimit } from '../../../dist/pricing/calculate.js';
import { evaluatePricingExclusions } from '../../../dist/pricing/guidance.js';
import { decimal, fullItemCostSchema, lengthUnit, priceUnit, sourceDecimal } from '../../../dist/pricing/model.js';
import { verifyPortableExport } from '../../../dist/pricing/portable-export.js';

export const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = object => hash(JSON.stringify(object));
const text = z.string().trim().min(1).max(2000);
const label = z.string().regex(/^[a-zA-Z0-9_-]{1,160}$/).refine(v => !(v in Object.prototype) && v !== 'prototype');
const sha = z.string().regex(/^[a-f0-9]{64}$/);
const dimension = z.strictObject({
  attribute: label, catalogUnit: lengthUnit,
  value: decimal.optional(), unit: lengthUnit.optional()
}).refine(d => (d.value == null) === (d.unit == null));
const quote = z.strictObject({
  sourceRef: text, rate: sourceDecimal, currency: z.string().regex(/^[A-Z]{3}$/),
  basis: z.enum(['area','length','item']), unit: priceUnit,
  dimensions: z.array(dimension).min(1).max(2),
  match: z.record(label, z.array(z.union([text, z.number(), z.boolean()])).min(1)).refine(o => Object.keys(o).length > 0),
  descendants: z.record(label, z.array(z.union([text,z.number(),z.boolean()])).min(1)).optional(),
  mpn: text.optional(), evidence: text,
  operations: z.array(z.strictObject({
    op: z.enum(['multiply','divide','add','subtract']), operand: decimal, reason: text
  })).max(12).default([])
});
const input = z.strictObject({
  title: text, familyId: text, sourceSha256: sha, knowledgeSha256: sha, supplier: text,
  slot: z.number().int().min(1).max(4), currency: z.string().regex(/^[A-Z]{3}$/),
  expectedProducts: z.number().int().positive(), expectedOwners: z.number().int().positive(),
  maxChangePercent: z.number().min(0).max(10000).optional(),
  rows: z.array(quote).min(1),
  coverage: z.array(z.strictObject({sourceRef: text, reason: text})).default([])
});
function requireThat(ok, reason) { if (!ok) throw new Error(reason); }
const attrs = p => p.resolved_custom_attributes;
const raw = p => p.custom_attributes;
const fmt = n => Number.isFinite(n) ? (Number(n.toFixed(2)) === n ? n.toFixed(2) : String(n)) : null;

function indexCatalog(catalog, spec) {
  const {family, products, attributes, capturedAt, pages, complete} = catalog;
  requireThat(complete === true && pages > 0 && family.id === spec.familyId && family.name &&
    Number.isFinite(Date.parse(capturedAt)) && products.length === spec.expectedProducts, 'Incomplete family or changed product count');
  const byId = new Map(products.map(p => [p.id,p]));
  const skus = new Set(products.map(p => p.sku));
  requireThat(byId.size === products.length && skus.size === products.length, 'Duplicate product ID or SKU');
  const descendants = new Map(products.map(p => [p.id,[]]));
  for (const p of products) {
    requireThat(p.id && p.sku && p.product_family_id === family.id && raw(p) && attrs(p) &&
      [1,2,3].includes(p.product_level), 'Invalid product evidence');
    let current = p;
    while (current.product_level > 1) {
      const parent = byId.get(current.parent_id);
      requireThat(parent && parent.product_level === current.product_level - 1, 'Incomplete ancestry');
      descendants.get(parent.id).push(p);
      current = parent;
    }
    requireThat(current.parent_id == null, 'Root has a parent');
  }
  const target = 'supplier_' + spec.slot + '_cost';
  const level = {parent_level: 1, variant_level: 2}[attributes[target]?.level];
  requireThat(level && attributes[target].id && attributes[target].label === target &&
    ['DecimalAttribute','NumberAttribute','IntegerAttribute'].includes(attributes[target].type),
    'Unresolved cost level or non-numeric target');
  for (const slot of [1,2,3,4]) {
    for (const key of ['name','mpn','cost']) requireThat(attributes['supplier_'+slot+'_'+key]?.level,
      'Incomplete supplier configuration. Review all four slots.');
    const options = attributes['supplier_'+slot+'_name'].options;
    requireThat(Array.isArray(options) && options.filter(s => s === spec.supplier).length === 1,
      'Supplier option missing or ambiguous. Review setup separately.');
    if (slot !== spec.slot) requireThat(!products.some(p => attrs(p)['supplier_'+slot+'_name'] === spec.supplier),
      'Supplier appears in another slot. Resolve before mapping.');
  }
  const owners = products.filter(p => p.product_level === level);
  requireThat(owners.length === spec.expectedOwners, 'Configured owner count changed');
  requireThat(!products.some(p => p.product_level < level && raw(p)[target] != null),
    'Found cost above the configured owner level');
  return {owners, descendants, target, byId};
}

// Every source dimension is checked independently by the shared exact calculator.
// Multiple same-gauge rows may differ by size. Never silently discard a unit error.
function compute(row, p, definitions) {
  const values = {rate:row.rate,unit:row.unit};
  const dimensions = row.dimensions.map((d,i) => {
    requireThat(definitions[d.attribute]?.level, 'Missing dimension configuration');
    const unit = definitions[d.attribute].name?.match(/\((mm|cm|m|in|ft)\.?\)\s*$/i)?.[1]?.toLowerCase();
    requireThat(!unit || unit === d.catalogUnit, 'Reviewed unit conflicts with the attribute name');
    const v = 'size'+i, u = 'unit'+i;
    if (d.value != null) { values[v] = d.value; values[u] = d.unit; }
    return {product_attribute:d.attribute, product_unit:d.catalogUnit,
      ...(d.value == null ? {} : {source:{value_column:v,unit_column:u}})};
  });
  const basis = fullItemCostSchema.parse({price_basis:row.basis,price_unit:row.unit,price_unit_column:'unit',dimensions});
  const result = calculateWithTrace({
    source_column:'rate', full_item_cost:basis, decimals:2, minimum:'0', maximum:'999999999999',
    operations:row.operations.map(({op,operand}) => ({op,operand,role:'pricing_adjustment'}))
  },{values},{attributes:attrs(p)});
  const qty = result.trace.full_item_quantity;
  const size = result.trace.dimensions.map(d => d.product_value+' '+d.product_unit).join(' × ');
  const adjustment = row.operations.map(o => o.op+' '+o.operand+' ('+o.reason+')').join(', ');
  const trace = [row.evidence,size,row.rate+' '+row.currency+'/'+row.unit+' × '+qty.numerator+
    (qty.denominator === '1' ? '' : '/'+qty.denominator),adjustment,'Final half-up rounding to cents'].filter(Boolean).join(' · ');
  return {value:result.value,trace,calculation:result.trace};
}

export function knowledgeInfo(store) {
  const k = verifyPortableExport(store);
  return {revision:k.source.workflow.revision, sha256:k.integrity.sha256, capturedAt:k.captured_at,
    instructions:k.workflow.instructions.filter(x => x.status === 'active'),
    exclusions:k.workflow.exclusions.filter(x => x.status === 'active'),
    dictionaryCount:k.dictionary.entries.length, ruleStatuses:k.calculation_rules.current.map(x => x.status)};
}

export function review(catalog, quotes, source, store) {
  const spec = input.parse(quotes);
  const knowledge = knowledgeInfo(store);
  requireThat(knowledge.sha256 === spec.knowledgeSha256, 'Re-read current instructions and exclusions. Knowledge changed.');
  requireThat(source.sha256 === spec.sourceSha256, 'Source file checksum mismatch');
  requireThat(spec.rows.every(r => r.currency === spec.currency), 'Mixed or unexpected currency');
  const {owners,descendants,target,byId} = indexCatalog(catalog,spec);
  const schema = catalog.attributes;
  const slot = 'supplier_'+spec.slot+'_';
  const used = new Set();
  const lines = [];
  const tested = new Map();
  function protection(p) {
    if (attrs(p).is_sample === true) return 'Sample pricing excluded';
    if (attrs(p).is_sample !== false) return 'Sample status unknown';
    const result = evaluatePricingExclusions(knowledge,
      {product_family_id:p.product_family_id,attributes:attrs(p)},target);
    return result.blocked.map(b=>b.reason).join(' ');
  }
  for (const p of owners.sort((a,b) => a.sku.localeCompare(b.sku))) {
    const all = descendants.get(p.id);
    const a = attrs(p), current = a[target];
    const line = {id:'owner/'+p.id+'/'+target, sku:p.sku, productId:p.id, attribute:target,
      attributeId:schema[target].id, description:p.label || p.sku, supplier:spec.supplier,
      sourceRef:'', sourceRate:null, current:fmt(current), calculated:null, reason:'', trace:'',
      children:all.map(q=>q.sku), overrides:all.filter(q=>Object.hasOwn(raw(q),target)).map(q=>q.sku),
      primarySupplier:a.primary_supplier ?? null, material:a.material_id ?? null, mpn:a[slot+'mpn'] ?? null,
      method:a.price_calculation_method ?? null,
      ownerLevel:schema[target].level, parentId:p.parent_id, status:'blocked'};
    lines.push(line);
    const held = [p,...all].map(q=>[q,protection(q)]).find(([,why])=>why);
    if (held) {
      line.status='protected'; line.reason=held[0].sku+' · '+held[1]; continue;
    }
    try {
      requireThat(a[slot+'name'] === spec.supplier, 'Supplier missing or different at this owner');
      requireThat(schema.primary_supplier && schema.price_calculation_method && schema.is_sample &&
        a.primary_supplier && a.price_calculation_method, 'Missing primary supplier, calculation method or sample configuration');
      requireThat(Number.isFinite(current) && current >= 0 && raw(p)[target] === current, 'Verify stored cost and inheritance owner');
      // Verify the configured supplier name separately from the cost.
      const name = slot+'name';
      let nameOwner = p;
      if (schema[name].level === 'parent_level' && p.parent_id) nameOwner = byId.get(p.parent_id);
      requireThat((schema[name].level !== 'variant_level' || p.product_level === 2) &&
        raw(nameOwner)[name] === spec.supplier &&
        (nameOwner === p || !Object.hasOwn(raw(p),name)), 'Verify supplier-name owner or override');
      requireThat(!line.overrides.length, 'Possible explicit cost overrides. Inspect affected descendants.');
      requireThat(all.every(q=>attrs(q)[target] === current && attrs(q)[name] === spec.supplier),
        'Inconsistent or unavailable inherited supplier evidence');
      const candidates = spec.rows.filter(row => {
        let unknown = false;
        for (const [key,allowed] of Object.entries(row.match)) {
          const v = key==='sku' ? p.sku : a[key];
          if (v == null || (key !== 'sku' && !schema[key])) unknown = true;
          else if (!allowed.includes(v)) return false;
        }
        requireThat(!unknown, 'Missing product evidence for a possible source match');
        return true;
      });
      if (!candidates.length) { line.status='unpriced'; line.reason='No matching quote. Preserve the existing cost.'; continue; }
      const matches = [];
      for (const row of candidates) {
        try { matches.push({row,...compute(row,p,schema)}); }
        catch(e) {
          if (e.message.startsWith('Source full-item dimension differs')) continue;
          throw e;
        }
      }
      requireThat(matches.length === 1, matches.length ? 'Conflicting source rows' : 'Full stock dimensions differ');
      const {row,value,trace,calculation} = matches[0];
      used.add(row);
      Object.assign(line,{sourceRef:row.sourceRef,sourceRate:row.rate,trace,calculation});
      // A direct value below the configured level could be an override even
      // if the resolved values agree today. Keep the whole owner on hold.
      const fields = new Set([name,slot+'mpn','primary_supplier','price_calculation_method',
        ...Object.keys(row.match),...Object.keys(row.descendants ?? {}),...row.dimensions.map(d=>d.attribute)]);
      fields.delete('sku');
      for (const key of fields) {
        const depth = {parent_level:1,variant_level:2}[schema[key]?.level];
        if (!depth) continue;
        for (const item of [p,...all]) {
          if (item.product_level <= depth) continue;
          const parent = byId.get(item.parent_id);
          if (Object.hasOwn(raw(item),key) || attrs(item)[key] !== attrs(parent)[key])
            line.overrides.push(item.sku+' · '+key);
        }
      }
      requireThat(!line.overrides.length, 'Possible overrides or inconsistent inherited evidence');
      for (const [key,allowed] of Object.entries(row.match))
        if (key !== 'sku') requireThat(all.every(q => allowed.includes(attrs(q)[key])),
          'Owner match does not cover all descendants');
      for (const [key,allowed] of Object.entries(row.descendants ?? {}))
        requireThat(schema[key] && all.length && all.every(q => allowed.includes(attrs(q)[key])),
          'Descendant match failed. Review scope and child values.');
      for (const d of row.dimensions)
        requireThat(all.every(q => attrs(q)[d.attribute] === a[d.attribute]), 'Inconsistent descendant stock dimensions');
      requireThat(!row.mpn || !a[slot+'mpn'] || a[slot+'mpn'] === row.mpn, 'Supplier MPN differs');
      if (row.mpn && !a[slot+'mpn']) line.reason='Source MPN missing in catalog. Review separately.';
      requireThat(schema[target].type !== 'IntegerAttribute' || Number.isInteger(value), 'Non-integer cost for integer field');
      requireThat(value > 0, 'Zero cost requires separate review');
      line.calculated = value.toFixed(2);
      if (value !== current && spec.maxChangePercent != null)
        requireThat(withinChangeLimit(current,value,spec.maxChangePercent), 'Outside reviewed change limit');
      line.status = value === current ? 'matched' : 'different';
      const material = a.material_id || line.mpn;
      if (material) {
        const key = JSON.stringify([material,a.color_name,a.grade,a.series,a.raw_material_width,a.raw_material_length,
          a.price_calculation_method,row.unit]);
        if (!tested.has(key)) tested.set(key,[]);
        tested.get(key).push(line);
      }
    } catch(e) { line.reason = e instanceof z.ZodError ? 'Invalid basis, units or dimensions' : e.message; }
  }
  for (const group of tested.values()) {
    if (new Set(group.map(l=>l.calculated)).size > 1) for (const l of group) {
      l.status='blocked'; l.reason='Conflicting calculated costs for the same qualified material';
    }
  }
  const coverage = [...spec.coverage, ...spec.rows.filter(r=>!used.has(r)).map(r=>({
    sourceRef:r.sourceRef, reason:'Unused quote. '+r.evidence, rate:r.rate
  }))];
  for (const [i,item] of coverage.entries()) lines.push({
    id:'coverage/'+i,sku:'—',description:'Source coverage',productId:null,attribute:target,
    supplier:spec.supplier,sourceRef:item.sourceRef,sourceRate:item.rate ?? null,current:null,
    calculated:null,status:'unmapped',reason:item.reason,trace:'',children:[],overrides:[]
  });
  const body = {title:spec.title, generatedAt:catalog.capturedAt, family:catalog.family.name,
    familyId:catalog.family.id, currency:spec.currency, source, knowledge:{revision:knowledge.revision,sha256:knowledge.sha256},
    snapshotDigest:digest(catalog), quoteDigest:digest(spec), productCount:catalog.products.length,
    executable:false,lines};
  return {id:digest(body),...body};
}

export function render(report,template) {
  const data = JSON.stringify(report).replaceAll('<','\\u003c');
  requireThat(template.split('/*REVIEW_DATA*/').length === 2, 'Missing or duplicated report marker');
  return template.replace('/*REVIEW_DATA*/',()=>data);
}

export function checkDraft(report, draft) {
  const {id,...body} = report;
  requireThat(id === digest(body) && body.executable === false, 'Review content changed');
  const parsed = z.strictObject({reportId:z.literal(id), decisions:z.array(z.strictObject({
    id:text, decision:z.enum(['hold','rejected','edited','selected']),
    note:z.string().max(2000).optional(),
    amount:z.string().regex(/^(?:0|[1-9]\d{0,11})(?:\.\d{1,2})?$/).optional()
  }))}).parse(draft);
  const lines = new Map(body.lines.map(l => [l.id,l]));
  const seen = new Set();
  for (const d of parsed.decisions) {
    const line = lines.get(d.id);
    requireThat(line && !seen.has(d.id), 'Unknown or repeated decision');
    seen.add(d.id);
    if (d.decision === 'selected' || d.decision === 'edited')
      requireThat(line.status === 'different', 'Only a reviewed difference can be selected or edited');
    requireThat(d.decision === 'edited' ? d.amount && d.note?.trim() : d.amount == null,
      'An edit requires an amount and a reason');
  }
  return {reportId:id, executable:false, counts:counts(parsed.decisions,'decision'), undecided:lines.size-seen.size};
}

export function counts(rows, key) {
  const totals = {};
  for (const r of rows) totals[r[key]] = (totals[r[key]] ?? 0) + 1;
  return totals;
}
