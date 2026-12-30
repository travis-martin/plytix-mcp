import assert from 'node:assert/strict';
import test from 'node:test';
import collect from '../skills/plytix-price-review/scripts/collect.mjs';

const familyId = 'family';
const label = 'supplier_1_name';
const definition = { id: 'supplier', label, name: 'Supplier', type: 'DropdownAttribute',
  description: 'Supplier slot', options: ['North', 'South'], unrelated: 'not retained' };
const link = { product_attribute_definition_id: definition.id, product_family_id: familyId, level: 'parent_level' };
const family = { id: familyId, name: 'Test sheets', product_family_attributes: [link] };
const root = {
  id: 'root', sku: 'S', label: 'Sheet', product_level: 1, product_family_id: familyId,
  custom_attributes: { [label]: 'North', is_sample: false, private_note: 'irrelevant' },
  resolved_custom_attributes: { [label]: 'North', is_sample: false, supplier_2_cost: 0 },
  unrelated: 'not retained',
};
const child = {
  ...root, id: 'child', sku: 'S1', parent_id: 'root', product_level: 2,
  custom_attributes: { grade: 'C', supplier_2_mpn: null },
};
const continuation = { next_page: { _page: 2 } };

function fixture({ config = { data: family }, defs = [{ data: [definition] }],
  products = [{ data: [root] }] } = {}) {
  const calls = [];
  async function read(name, args) {
    calls.push({ name, args });
    switch (name) {
      case 'get_product_families': return config;
      case 'search_product_attribute_definitions': return defs.shift();
      case 'search_products': return products.shift();
      default: throw new Error('Unexpected request');
    }
  }
  return { read, calls };
}

test('official reads stay scoped and preserve absent, null, zero and inherited values', async () => {
  const { read, calls } = fixture({
    products: [{ data: [child], pagination: continuation }, { data: [root], errors: [] }],
  });
  const result = await collect(read, { familyId, labels: ['grade'] });
  assert.deepEqual(calls.map(c => c.name), [
    'get_product_families', 'search_product_attribute_definitions', 'search_products', 'search_products',
  ]);
  const scope = { product_family_id: familyId };
  assert.deepEqual(calls[2].args, { filter: { _or: [{ _and: [scope] }] } });
  assert.deepEqual(calls[3].args, { filter: { _and: [{ _or: [scope] }, { '_!or': [{ id: 'child' }] }] } });
  assert.equal(result.complete, true);
  assert.equal(result.pages, 2);
  assert.deepEqual(result.family, { id: familyId, name: family.name });
  assert.deepEqual(result.attributes[label], { id: definition.id, label, level: link.level, name: definition.name,
    type: definition.type, options: definition.options, description: definition.description });
  assert.deepEqual(result.products[0].custom_attributes, { grade: 'C', supplier_2_mpn: null });
  assert.deepEqual(result.products[0].resolved_custom_attributes, child.resolved_custom_attributes);
  assert.deepEqual(result.products[1].custom_attributes, { [label]: 'North', is_sample: false });
  assert.equal(result.products[1].parent_id, null);
  assert.equal(JSON.stringify(result).includes('not retained'), false);
});

test('definition searches split at 20 and omit definitions not assigned to this family', async () => {
  const { read, calls } = fixture({ defs: [{ data: [definition] }, { data: [{ id: 'opt', label: 'finish' }] }] });
  const result = await collect(read, { familyId, labels: ['grade', 'finish', 'grade'] });
  assert.equal(calls[1].args.filter._or.length, 20);
  assert.deepEqual(calls[2].args.filter._or, [{ _and: [{ label: 'finish' }] }]);
  assert.deepEqual(Object.keys(result.attributes), [label]);
  const dup = fixture({ defs: [{ data: [definition] }, { data: [{ ...definition, label: 'finish' }] }] });
  await assert.rejects(collect(dup.read, { familyId, labels: ['grade', 'finish'] }), /duplicate attribute/);
});

test('incomplete, repeated or out-of-scope pages cannot create a complete snapshot', async () => {
  const first = { data: [root], pagination: continuation };
  for (const [products, reason] of [
    [[first, { data: [root] }], /duplicate ID/],
    [[first, { data: [{ ...child, sku: root.sku }] }], /SKU/],
    [[{ data: [{ ...root, product_family_id: 'unexpected' }] }], /family/],
    [[{ data: [child] }], /parent chain/],
    [[{ data: [root, { ...child, product_level: 3 }] }], /parent chain/],
    [[{ data: [root], errors: [{ name: 'partial' }] }], /error/],
    [[{ data: [root], isError: true }], /error/],
    [[{ data: [{ ...root, custom_attributes: null }] }], /stored or resolved/],
    [[{ data: [], pagination: continuation }], /incomplete/],
    [[{ data: [] }], /No family products/],
    [[{ data: [root], pagination: { next_page: 'invalid' } }], /incomplete/],
  ]) {
    await assert.rejects(collect(fixture({ products }).read, { familyId }), reason);
  }
  await assert.rejects(collect(fixture({ products: [first] }).read, { familyId, maxPages: 1 }), /page limit/);
});

test('reject ambiguous family assignments, unexpected attributes and unsafe input fields', async () => {
  for (const config of [
    { ...family, id: 'other' }, { ...family, product_family_attributes: [link, link] },
    { ...family, product_family_attributes: [{ ...link, product_family_id: 'other' }] },
  ]) {
    await assert.rejects(collect(fixture({ config: { data: config } }).read, { familyId }), /family/);
  }
  const defs = [{ data: [{ ...definition, label: 'private_note' }] }];
  await assert.rejects(collect(fixture({ defs }).read, { familyId }), /unexpected/i);
  const { read, calls } = fixture();
  for (const labels of [['__proto__'], ['constructor'], [{ label }], ['unsafe.label']]) {
    await assert.rejects(collect(read, { familyId, labels }), /Invalid/);
  }
  assert.equal(calls.length, 0);
});

test('do not echo errors containing connector payloads', async () => {
  await assert.rejects(collect(async () => { throw new Error('private'); }, { familyId }), {
    message: 'Official get_product_families failed. Check the connection before retrying.',
  });
});
