# Reviewed quote input

Create strict JSON from reviewed evidence. Bind the actual file SHA-256 and the verified knowledge checksum returned by the guidance command. The example uses fictitious identifiers and an illustrative rate.

```json
{
  "title": "Full sheet cost review",
  "familyId": "family-id",
  "sourceSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "knowledgeSha256": "0000000000000000000000000000000000000000000000000000000000000000",
  "supplier": "Supplier on file",
  "slot": 1,
  "currency": "USD",
  "expectedProducts": 12,
  "expectedOwners": 2,
  "maxChangePercent": 10,
  "rows": [{
    "sourceRef": "June workbook, tab Sheet, F17",
    "rate": "1.23456789",
    "basis": "area",
    "unit": "ft2",
    "currency": "USD",
    "dimensions": [
      {"attribute":"raw_material_width","catalogUnit":"in","value":"48","unit":"in"},
      {"attribute":"raw_material_length","catalogUnit":"in","value":"96","unit":"in"}
    ],
    "match": {"actual_thickness_decimal":[0.25],"color_name":["Clear"]},
    "evidence": "Per square foot for the reviewed clear grade and volume tier."
  }],
  "coverage": [{"sourceRef":"Sheet F18","reason":"Alternate stock size outside this family"}]
}
```

- Supply independent counts and use the current numbered slot. The optional maximum change is a reviewed percentage. Do not invent a threshold. Conditions in `match` all apply to the cost owner. Each array lists exact alternatives with their original types. Use `sku` for an explicit owner when necessary. Optional `descendants` uses the same structure and requires all descendants to match. Use for fields held below a shared cost. Match narrowly, preserving unused and ambiguous rows. Include the relevant source restrictions in evidence. Put unquoted rows, ambiguous mappings and unsupported calculations in coverage without a price.
- Use `item` with unit `item`, `length` with one dimension, or `area` with two. Units are mm, cm, m, in, ft or their squares with suffix 2. Dimensions are the full raw item, with catalog units independently confirmed from schema. Omit both source value and source unit only when no size is supplied. Item pricing checks supplied dimensions without multiplying by them. Use a single reviewed currency. If the material has no supported physical basis, hold it for manual review.
- Optional `mpn` is compared when available. Optional `operations` is an ordered list of reviewed arithmetic adjustments such as `{"op":"multiply","operand":"0.97","reason":"Documented 3% discount"}`. Supported operations are multiply, divide, add and subtract. Never encode physical dimensions as adjustments. Review dates, tiers, masking, manufacturer identity, exclusions and eligibility in context. Free text is never executed.
- Every review is a draft. All owners at the configured level stay visible, including protected and unpriced items. Extra source rows remain in coverage. Lines marked blocked need investigation. Resolve edited numbers against original evidence and rebuild before any further selection.
