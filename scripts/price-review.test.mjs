import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createPortableExport } from '../dist/pricing/portable-export.js';
import { checkDraft, counts, hash, knowledgeInfo, render, review } from '../skills/plytix-price-review/scripts/engine.mjs';

const at = '2026-01-01T00:00:00Z';
const familyId = 'fixture-family';
const supplier = 'Example Supplier';
const target = 'supplier_1_cost';
const source = { name: 'example.csv', sha256: hash('synthetic supplier sheet') };
const wrap = (tool, data) => ({
  metadata: { tool, status: 'ok', generated_at: at },
  data: { storage_scope: { mode: 'organization', workspace_id: 'example' },
    storage_backend: 'file', updated_at: at, revision: 1, ...data },
});
const { document: store } = createPortableExport({
  organization: 'Test', captured_at: at,
  workflow: wrap('pricing_guidance_get', {
    version: 1, digest: hash('fixture'), complete_for_save: true, retained_history_revisions: 0,
    instructions: [], exclusions: [{ id: 'special', title: 'Special color', family_ids: [familyId],
      status: 'active', target_attributes: [target], reason: 'Custom quote', source_ref: 'Fixture policy',
      all: [{ attribute: 'color_name', operator: 'equals', values: ['Custom'] }] }],
  }),
  dictionary_pages: [wrap('pricing_dictionary_get', { entries: [], total: 0, matched: 0,
    page: 1, page_size: 100, has_more: false, retained_history_revisions: 0 })],
  rules: wrap('pricing_rules_get', { rules: [] }),
});

function fixture() {
  const attributes = {};
  function define(label, level, type = 'TextAttribute', extra = {}) {
    attributes[label] = { id: 'id-' + label, label, name: label, level, type, ...extra };
  }
  for (const slot of [1, 2, 3, 4]) {
    define('supplier_' + slot + '_name', 'parent_level', 'DropdownAttribute', { options: [supplier] });
    define('supplier_' + slot + '_cost', 'variant_level', 'DecimalAttribute');
    define('supplier_' + slot + '_mpn', 'variant_level');
  }
  for (const label of ['color_name', 'primary_supplier', 'price_calculation_method', 'material_id']) {
    define(label, 'variant_level');
  }
  define('is_sample', 'no_level', 'BooleanAttribute');
  for (const label of ['raw_material_width', 'raw_material_length']) define(label, 'variant_level', 'DecimalAttribute');
  function product(sku, parent, raw) {
    return {
      id: sku, sku, parent_id: parent?.id ?? null, product_level: (parent?.product_level ?? 0) + 1,
      product_family_id: familyId, custom_attributes: { ...raw, is_sample: false },
      resolved_custom_attributes: { ...parent?.resolved_custom_attributes, ...raw, is_sample: false },
    };
  }
  const root = product('R', null, { supplier_1_name: supplier });
  const owner = product('O', root, {
    [target]: 71.84, raw_material_width: 48, raw_material_length: 96, primary_supplier: 'Supplier 1',
    color_name: 'Standard', material_id: 'stock', price_calculation_method: 'Areal',
  });
  const child = product('C', owner, {});
  const catalog = { family: { id: familyId, name: 'Demo' }, capturedAt: at, pages: 1, complete: true,
    products: [child, owner, root], attributes };
  const row = {
    sourceRef: 'Sheet!A2', rate: '2.245123456789012345', currency: 'USD', basis: 'area', unit: 'ft2',
    dimensions: [{ attribute: 'raw_material_width', catalogUnit: 'in', value: '1219.2', unit: 'mm' },
      { attribute: 'raw_material_length', catalogUnit: 'in', value: '8', unit: 'ft' }],
    match: { sku: [owner.sku] }, evidence: 'Standard stock price per square foot',
  };
  const spec = { title: 'Example', familyId, slot: 1, supplier, currency: 'USD', sourceSha256: source.sha256,
    knowledgeSha256: store.integrity.sha256, expectedProducts: 3, expectedOwners: 1, rows: [row] };
  return { root, owner, child, catalog, spec, row, run: () => review(catalog, spec, source, store) };
}

test('one owner uses the unrounded rate and converted live dimensions with no descendant duplication', () => {
  const { run, row } = fixture();
  const report = run();
  assert.equal(report.executable, false);
  assert.deepEqual(counts(report.lines, 'status'), { matched: 1 });
  const [line] = report.lines;
  assert.equal(line.sku, 'O');
  assert.deepEqual(line.children, ['C']);
  assert.equal(line.sourceRate, row.rate);
  assert.equal(line.current, '71.84');
  assert.equal(line.calculated, '71.84');
  assert.deepEqual(line.calculation.full_item_quantity, { numerator: '32', denominator: '1' });
  assert.equal(line.sourceRef, row.sourceRef);
  assert.equal(report.id, run().id);
});

test('a per-sheet price rounds once, and a change limit can hold a difference', () => {
  const { row, run, spec } = fixture();
  Object.assign(row, { rate: '72.125', unit: 'item', basis: 'item' });
  const [line] = run().lines;
  assert.equal(line.calculated, '72.13');
  assert.equal(line.status, 'different');
  spec.maxChangePercent = 0;
  assert.equal(run().lines[0].status, 'blocked');
});

test('sample or protected owner or child cannot be included, even with incomplete evidence', () => {
  for (const product of ['owner', 'child']) {
    for (const patch of [{ color_name: ' Custom ' }, { color_name: null }, { is_sample: true }, { is_sample: null }]) {
      const f = fixture();
      Object.assign(f[product].resolved_custom_attributes, patch);
      const [line] = f.run().lines;
      assert.equal(line.status, 'protected');
      assert.equal(line.calculated, null);
      assert.ok(line.reason.includes(f[product].sku));
    }
  }
});

test('slot drift and incomplete family evidence stop the review', () => {
  for (const change of [
    f => { f.child.resolved_custom_attributes.supplier_2_name = supplier; },
    f => { f.catalog.attributes.supplier_3_name.options = []; },
    f => { delete f.catalog.attributes.supplier_4_cost; },
    f => { f.root.custom_attributes[target] = 1; },
    f => { f.child.parent_id = f.root.id; },
    f => { f.catalog.complete = false; },
    f => { f.spec.expectedOwners++; },
    f => { f.spec.expectedProducts++; },
    f => { f.row.currency = 'EUR'; },
    f => { delete f.row.dimensions[0].unit; },
    f => { f.row.rate = '1.1234567890123456789'; },
  ]) {
    const f = fixture();
    change(f);
    assert.throws(f.run);
  }
});

test('equal explicit costs, changed children, incompatible stock, and conflicting rows hold the owner', () => {
  for (const change of [
    f => { f.child.custom_attributes[target] = f.owner.custom_attributes[target]; },
    f => { f.child.resolved_custom_attributes[target] = 20; },
    f => { f.row.dimensions[0].value = '1200'; },
    f => { delete f.owner.resolved_custom_attributes.raw_material_length; },
    f => { f.row.unit = 'ft'; },
    f => { f.spec.rows.push({ ...f.row, rate: '3', sourceRef: 'Sheet!A3' }); },
  ]) {
    const f = fixture();
    change(f);
    assert.equal(f.run().lines[0].status, 'blocked');
  }
});

test('check target IDs, inherited match fields, equal name overrides and declared catalog units', () => {
  const absent = fixture();
  delete absent.catalog.attributes[target].id;
  assert.throws(absent.run, /target/);
  for (const change of [
    f => { f.child.custom_attributes.supplier_1_name = supplier; },
    f => { f.row.match = {color_name:['Standard']}; f.child.resolved_custom_attributes.color_name = 'Other'; },
    f => { f.catalog.attributes.raw_material_width.name = 'Stock width (cm)'; }
  ]) {
    const f = fixture();
    change(f);
    assert.equal(f.run().lines[0].status, 'blocked');
  }
});

test('unpriced owners, unused alternative sizes and explicit coverage stay visible', () => {
  const { run, row, spec } = fixture();
  const other = structuredClone(row);
  other.dimensions[0].value = '2000';
  other.sourceRef = 'Sheet!A3';
  spec.rows.push(other);
  spec.coverage = [{ sourceRef: 'Sheet!A4', reason: 'No quoted rate' }];
  assert.deepEqual(counts(run().lines, 'status'), { matched: 1, unmapped: 2 });
  row.match.sku = other.match.sku = ['elsewhere'];
  assert.deepEqual(counts(run().lines, 'status'), { unpriced: 1, unmapped: 3 });
});

test('different prices for identical qualified material block every matching owner', () => {
  const { run, catalog, owner, row, spec } = fixture();
  catalog.products.push({ ...structuredClone(owner), id: 'other', sku: 'other' });
  spec.expectedOwners++;
  spec.expectedProducts++;
  spec.rows.push({ ...row, match: { sku: ['other'] }, rate: '3', sourceRef: 'Sheet!A3' });
  assert.deepEqual(counts(run().lines, 'status'), { blocked: 2 });
});

test('verify portable guidance, quote source and reviewed knowledge checksums', () => {
  const altered = structuredClone(store);
  altered.workflow.exclusions = [];
  assert.throws(() => knowledgeInfo(altered), /checksum/);
  const { run, spec } = fixture();
  spec.knowledgeSha256 = hash('another revision');
  assert.throws(run, /Knowledge changed/);
  spec.knowledgeSha256 = store.integrity.sha256;
  spec.sourceSha256 = hash('another input');
  assert.throws(run, /checksum/);
});

test('drafts must bind to unchanged report contents and only select reviewed differences', () => {
  const { run, row } = fixture();
  const matched = run();
  const id = matched.lines[0].id;
  const selected = { id, decision: 'selected' };
  assert.throws(() => checkDraft(matched, { reportId: matched.id, decisions: [selected] }));
  row.rate = '3';
  const report = run();
  const draft = decisions => ({ reportId: report.id, decisions });
  const edit = { id, decision: 'edited', amount: '99.12', note: 'Check discount' };
  assert.equal(checkDraft(report, draft([edit])).executable, false);
  assert.deepEqual(checkDraft(report, draft([selected])).counts, { selected: 1 });
  for (const invalid of [
    draft([selected, selected]), draft([{ ...selected, id: 'unknown' }]),
    draft([{ ...edit, note: ' ' }]), draft([{ ...edit, amount: '0.001' }]),
    draft([{ ...selected, amount: '500' }]), draft([{ ...selected, apply: true }]),
    { ...draft([edit]), reportId: matched.id },
  ]) assert.throws(() => checkDraft(report, invalid));
  report.lines[0].calculated = '1.00';
  assert.throws(() => checkDraft(report, draft([selected])), /content changed/);
});

test('embedded evidence round-trips markup and dollar replacement tokens as inert text', () => {
  const { run, row } = fixture();
  row.evidence = '</script><script>alert(1)</script> $& $1';
  const report = run();
  const template = readFileSync(new URL('../skills/plytix-price-review/review.html', import.meta.url), 'utf8');
  const [before, after] = template.split('/*REVIEW_DATA*/');
  const output = render(report, template);
  const inserted = output.slice(before.length, output.length - after.length);
  assert.ok(!inserted.includes('<'));
  assert.deepEqual(JSON.parse(inserted), report);
  assert.throws(() => render(report, 'missing'));
  assert.throws(() => render(report, template + template));
});
