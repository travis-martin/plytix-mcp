// Self-contained so a host with an authenticated official connector can supply
// its own read(name, args) returning structuredContent. No credentials or HTTP.
export default async function collect(read, { familyId, labels = [], maxPages = 60 }) {
  const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
  const text = value => typeof value === 'string' && value.trim().length > 0;
  if (!text(familyId) || !Number.isSafeInteger(maxPages) || maxPages < 1 ||
      !Array.isArray(labels) || !labels.every(label => typeof label === 'string' &&
        /^[a-zA-Z0-9_-]{1,160}$/.test(label) && !(label in Object.prototype) && label !== 'prototype')) {
    throw new Error('Invalid family, attribute labels or page limit');
  }
  const wanted = [...new Set([
    'primary_supplier', 'raw_material_width', 'raw_material_length', 'price_calculation_method',
    'is_sample', 'color_name', 'material_id',
    ...[1, 2, 3, 4].flatMap(n => ['name', 'mpn', 'cost'].map(key => `supplier_${n}_${key}`)),
    ...labels,
  ])];
  async function request(name, args) {
    let result;
    try { result = await read(name, args); }
    catch { throw new Error(`Official ${name} failed. Check the connection before retrying.`); }
    if (!object(result) || result.isError || result.error || result.error_code ||
        (result.errors != null && (!Array.isArray(result.errors) || result.errors.length))) {
      throw new Error(`Official ${name} returned an error`);
    }
    return result;
  }
  const { data: family } = await request('get_product_families', {
    id: familyId, fields: ['id', 'name', 'product_family_attributes'],
  });
  if (family?.id !== familyId || !text(family.name) || !Array.isArray(family.product_family_attributes)) {
    throw new Error('Missing or unexpected family configuration');
  }
  const levels = new Map();
  for (const link of family.product_family_attributes) {
    const id = link?.product_attribute_definition_id;
    if (!text(id) || link.product_family_id !== familyId || levels.has(id) ||
        !['parent_level', 'variant_level', 'no_level'].includes(link.level)) {
      throw new Error('Ambiguous or incomplete family attribute configuration');
    }
    levels.set(id, link.level);
  }

  // This connector accepts grouped equality filters but rejects the _page
  // key it returns. Repeat the original scope excluding all previously seen
  // IDs, never an unfiltered search. This is bounded, not an atomic snapshot.
  async function search(name, conditions, accept) {
    const seen = new Set();
    for (let page = 1; page <= maxPages; page++) {
      const filter = page === 1 ? { _or: conditions.map(term => ({ _and: [term] })) }
        : { _and: [{ _or: conditions }, { '_!or': [...seen].map(id => ({ id })) }] };
      const { data, pagination } = await request(name, { filter });
      if (!Array.isArray(data) || (pagination != null && !object(pagination)) ||
          (pagination?.next_page != null && !object(pagination.next_page)) ||
          (!data.length && pagination?.next_page)) {
        throw new Error(`Invalid or incomplete ${name} page`);
      }
      for (const item of data) {
        if (!text(item?.id) || seen.has(item.id)) throw new Error(`Missing or duplicate ID in ${name}`);
        seen.add(item.id);
        accept(item);
      }
      if (!pagination?.next_page) return page;
    }
    throw new Error(`Incomplete ${name} at the page limit`);
  }

  const attributes = {};
  const found = new Set();
  const definitionIds = new Set();
  for (let i = 0; i < wanted.length; i += 20) {
    const batch = wanted.slice(i, i + 20);
    await search('search_product_attribute_definitions', batch.map(label => ({ label })), item => {
      const { id, label, name, type, options, description } = item;
      if (!batch.includes(label) || found.has(label) || definitionIds.has(id)) {
        throw new Error('Unexpected or duplicate attribute');
      }
      found.add(label);
      definitionIds.add(id);
      if (!levels.has(id)) return;
      if (!text(name) || !text(type) ||
          (options != null && (!Array.isArray(options) || !options.every(v => typeof v === 'string')))) {
        throw new Error('Invalid attribute definition');
      }
      attributes[label] = { id, label, name, type, level: levels.get(id) };
      if (options != null) attributes[label].options = options;
      if (text(description)) attributes[label].description = description;
    });
  }
  function pick(values) {
    if (!object(values)) throw new Error('Missing stored or resolved product attributes');
    return Object.fromEntries(wanted.filter(key => Object.hasOwn(values, key)).map(key => [key, values[key]]));
  }
  const products = [];
  const depth = new Map();
  const skus = new Set();
  const pages = await search('search_products', [{ product_family_id: familyId }], item => {
    const { id, sku, label, product_level, parent_id, product_family_id, modified } = item;
    if (product_family_id !== familyId || !text(sku) || skus.has(sku) ||
        ![1, 2, 3].includes(product_level) || (product_level === 1 ? parent_id != null : !text(parent_id))) {
      throw new Error('Unexpected family, SKU or product hierarchy');
    }
    skus.add(sku);
    depth.set(id, product_level);
    products.push({
      id, sku, label: text(label) ? label : null, parent_id: parent_id ?? null,
      product_level, product_family_id, modified: text(modified) ? modified : null,
      custom_attributes: pick(item.custom_attributes),
      resolved_custom_attributes: pick(item.resolved_custom_attributes),
    });
  });
  for (const item of products) {
    if (item.product_level > 1 && depth.get(item.parent_id) !== item.product_level - 1) {
      throw new Error('Incomplete parent chain in family search');
    }
  }
  if (!products.length) throw new Error('No family products returned. Verify scope and access.');
  return {
    family: { id: familyId, name: family.name }, capturedAt: new Date().toISOString(),
    complete: true, pages, products, attributes,
  };
}
