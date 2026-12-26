import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import { liveSaveDescriptors } from './liveSaveCatalog';
import { liveConversationReadDeclarations } from './liveConversationReadDeclarations';
import {
  liveStockHealthCatalog,
  liveStockHealthDescriptor,
} from './liveStockHealthDescriptor';
import {
  createStockLiveToolCatalog,
  liveArgumentLimit,
  liveResultLimit,
  type StockLiveToolDescriptor,
} from './stockLiveToolCatalog';

import { conversationNativeToolDefinition } from '@orot/agent-runtime';
import { publicMedicalTopicLabels } from '../agent/execution/publicWebQuery';
import { publicSearchToolDefinitions } from '../aiFeatures/integration/publicSearchToolDefinitions';
import type { LiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';
import { searchGatedLiveConversationTools } from './liveConversationToolPolicy';

export type { LiveCommonPolicy } from '../voiceSettings/liveResponsesSettingsIdentity';
export const liveReadResultItemLimit = 8;

const record = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

type Declaration = (typeof liveConversationReadDeclarations)[number];

/** Bound the provider arguments to the declared keys; the stock parser still
 * owns every field's meaning before a read. This is validation, not approval. */
function acceptsReadArguments(declaration: Declaration) {
  const properties: Record<
    string,
    { readonly type: string; readonly enum?: readonly string[] }
  > = declaration.parameters.properties;
  const required: readonly string[] = declaration.parameters.required;
  return (serialized: string) => {
    const value: unknown = JSON.parse(serialized);
    return (
      record(value) &&
      required.every(key => Object.hasOwn(value, key)) &&
      Object.entries(value).every(
        ([key, item]) =>
          Object.hasOwn(properties, key) &&
          typeof item === 'string' &&
          (!properties[key]!.enum || properties[key]!.enum!.includes(item)),
      )
    );
  };
}

/** The read result body: the called tool, its disclosed items and whether
 * the stock read or this projection left part of the result out. Only an
 * empty, incomplete result can also say that its source was unavailable. */
function acceptsReadResult(name: string) {
  return (serialized: string) => {
    const value: unknown = JSON.parse(serialized);
    if (
      jsonByteLength(value) > liveResultLimit ||
      !record(value) ||
      value.tool !== name ||
      typeof value.complete !== 'boolean' ||
      !Array.isArray(value.items) ||
      Object.keys(value).length !== (value.unavailable === true ? 4 : 3) ||
      (value.unavailable === true &&
        (value.complete || value.items.length > 0)) ||
      value.items.length > liveReadResultItemLimit
    )
      return false;
    const identities = new Set<string>();
    for (const item of value.items as unknown[]) {
      if (
        !record(item) ||
        Object.keys(item).length !== 3 ||
        typeof item.evidenceId !== 'string' ||
        !item.evidenceId ||
        identities.has(item.evidenceId) ||
        typeof item.evidenceRevision !== 'string' ||
        !item.evidenceRevision ||
        typeof item.content !== 'string' ||
        !item.content
      )
        return false;
      identities.add(item.evidenceId);
    }
    return true;
  };
}

const readDescriptors: StockLiveToolDescriptor[] =
  liveConversationReadDeclarations.map(declaration => ({
    declaration: {
      name: declaration.name,
      description: declaration.description,
      parameters: declaration.parameters,
    },
    arguments: {
      maxCodeUnits: liveArgumentLimit,
      acceptsExact: acceptsReadArguments(declaration),
    },
    result: {
      maxCodeUnits: liveResultLimit,
      acceptsExact: acceptsReadResult(declaration.name),
    },
  }));

/** The common-tools-v4 catalog: health first, then the reads and the saves of
 * a stored original. */
export const liveConversationReadCatalog = createStockLiveToolCatalog(
  'canonical-conversation-reads-v4',
  [liveStockHealthDescriptor, ...readDescriptors, ...liveSaveDescriptors],
);

const searchDescriptors = searchGatedLiveConversationTools.map(id => {
  const tool = publicSearchToolDefinitions.find(item => item.id === id)!;
  const { name, description, inputSchema } =
    conversationNativeToolDefinition(tool);
  return {
    declaration: { name, description, parameters: inputSchema },
    arguments: {
      maxCodeUnits: liveArgumentLimit,
      acceptsExact: (raw: string) =>
        Boolean(publicMedicalTopicLabels(JSON.parse(raw))),
    },
    result: {
      maxCodeUnits: liveResultLimit,
      acceptsExact: acceptsReadResult(name),
    },
  };
});

export const liveSearchCatalog = createStockLiveToolCatalog(
  'canonical-conversation-search-v5',
  [
    liveStockHealthDescriptor,
    ...readDescriptors,
    ...liveSaveDescriptors,
    ...searchDescriptors,
  ],
);

const catalogs = Object.freeze({
  'common-tools-v3': liveStockHealthCatalog,
  'common-tools-v4': liveConversationReadCatalog,
  'common-tools-v5': liveSearchCatalog,
  // The newer agreement names more kinds of records; the tools are the same.
  'common-tools-v6': liveSearchCatalog,
} satisfies Record<LiveCommonPolicy, unknown>);

/** One catalog per consent version. v3 keeps only the health tool until the
 * user reviews the v4 transfer scope; a v3 grant never reaches a v4 read. */
export function liveCommonCatalog(policy: LiveCommonPolicy) {
  return catalogs[policy];
}
