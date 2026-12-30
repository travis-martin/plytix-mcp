# Official connector collection

In a Codex session with the official Plytix MCP installed, discover the available tools. Resolve a family ID with `search_product_families`, using the exact name and a grouped filter such as `{"filter":{"_or":[{"_and":[{"name":"Reviewed family name"}]}]}}`. Check for ambiguity. A direct product read also accepts a SKU. Inspect formula definitions with `get_product_attribute_definitions` as needed.

The installed `scripts/collect.mjs` exports a self-contained function for a host that has MCP tools. No tokens or direct HTTP are needed. Inspect the trusted installed code first. For a host supporting the Codex functions runtime, adapt this example with the actual skill path, reviewed family ID, private output file and relevant labels. Run the function in the host, never inside a supplier workbook. Do not evaluate text sourced from catalog data, a review or a document.

```js
const moduleText = await tools.exec_command({
  cmd: "Get-Content -LiteralPath 'ABSOLUTE_SKILL_PATH/scripts/collect.mjs' -Raw"
})
if (moduleText.exit_code !== 0) throw Error("Reader unavailable")
const collect = eval("(" + moduleText.output.replace("export default ", "") + "\n)")
const read = async (name, args) => {
  if (!["get_product_families","search_product_attribute_definitions","search_products"].includes(name))
    throw Error("Unexpected tool")
  const result = await tools["mcp__codex_apps__plytix_mcp_" + name](args)
  if (result.isError || !result.structuredContent) throw Error("Read failed")
  return result.structuredContent
}
const snapshot = await collect(read,{
  familyId: "REVIEWED_ID",
  labels: ["nominal_thickness","actual_thickness_decimal","grade","series","manufacturing_process"]
})
text([snapshot.family.name,snapshot.products.length,snapshot.pages])
await tools.apply_patch("*** Begin Patch\n*** Add File: PRIVATE_NEW_PATH/snapshot.json\n+" +
  JSON.stringify(snapshot) + "\n*** End Patch")
```

Use a new file and verify transfer succeeded. The connector tested here rejected its own `_page` arguments. The collector uses grouped equality and excludes previously seen IDs until no next page remains. It stops on duplicate IDs, broken ancestry, unexpected scope or a page limit. A complete response is not an atomic snapshot. Confirm the independently expected owner and product counts. Recheck the live state before any future action.

Only requested labels are retained. Include all fields used for matching, exclusions and review. The collector preserves raw and resolved dictionaries separately. It does not treat equality as proof of inheritance. Test actual overrides separately before considering an execution workflow.
