import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import manifest from '../package.json' with { type: 'json' };
import { PlytixClient } from './client.js';
import { configureToolPolicy, type ToolPolicyOptions } from './tools/register.js';
import { registerProductTools } from './tools/products.js';
import { registerFamilyTools } from './tools/families.js';
import { registerAttributeTools } from './tools/attributes.js';
import { registerAttributeOptionTools } from './tools/attribute-options.js';
import { registerAssetTools } from './tools/assets.js';
import { registerCategoryTools } from './tools/categories.js';
import { registerVariantTools } from './tools/variants.js';
import { registerIdentifierTools } from './tools/identifier.js';
import { registerProductAttributeTools } from './tools/product-attributes.js';
import { registerRelationshipTools } from './tools/relationships.js';
import { registerCapabilityTools } from './tools/capabilities.js';
import { registerSchemaTools } from './tools/schema.js';
import { registerInheritanceTools } from './tools/inheritance.js';
import { registerDiscoveryTools, DISCOVERY_INSTRUCTIONS } from './tools/discovery.js';
import { KnowledgeService } from './knowledge/service.js';
import { registerPricingTools } from './tools/pricing.js';
import { registerWorkspaceTools } from './tools/workspace.js';
import { registerApprovalTools } from './tools/approval.js';
import type { KnowledgeRegistry } from './knowledge/registry.js';

export function createServer(
  client: PlytixClient, writeTools: ReadonlySet<string> = new Set(),
  options: ToolPolicyOptions & { knowledgeRegistry?: KnowledgeRegistry } = {},
) {
  const server = new McpServer({ name: 'plytix-mcp', version: manifest.version }, { instructions: DISCOVERY_INSTRUCTIONS });
  const knowledge = options.knowledge ?? new KnowledgeService(client, options.knowledgeRegistry, options.knowledgeWriteTools);
  configureToolPolicy(server, writeTools, client, { ...options, knowledge });
  registerProductTools(server, client);
  registerFamilyTools(server, client);
  registerAttributeTools(server, client);
  registerAttributeOptionTools(server, client);
  registerAssetTools(server, client);
  registerCategoryTools(server, client);
  registerVariantTools(server, client);
  registerProductAttributeTools(server, client);
  registerRelationshipTools(server, client);
  registerIdentifierTools(server);
  registerCapabilityTools(server);
  registerApprovalTools(server);
  registerSchemaTools(server, client);
  registerInheritanceTools(server, client);
  registerDiscoveryTools(server, client, knowledge);
  registerPricingTools(server, client);
  registerWorkspaceTools(server);
  return server;
}
