import { jsonByteLength } from '../aiFeatures/integration/evidenceUtils';
import { outsideConsent } from '../conversationTools/declaredToolResults';
import { liveSaveDescriptors } from './liveSaveCatalog';
import { conversationReadDeclarations } from '../conversationTools/conversationReadDeclarations';
import { liveStockHealthDescriptor } from './liveStockHealthDescriptor';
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

type Declaration = (typeof conversationReadDeclarations)[number];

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
  conversationReadDeclarations.map(declaration => ({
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

/** What a call answers for a read its consent version does not cover. Only
 * the tool name and this code cross to the model; nothing is read. */
export const liveOutsideConsentResult = (tool: string) =>
  JSON.stringify({ tool, ...outsideConsent });

/** The common-tools-v3 catalog lists the same tools as v4. Its consent covers
 * health results alone, so no item of another read can pass it. */
const liveOutsideReadCatalog = createStockLiveToolCatalog(
  'canonical-health-context-v3',
  [
    liveStockHealthDescriptor,
    ...readDescriptors.map(descriptor => ({
      ...descriptor,
      result: {
        maxCodeUnits: 256,
        acceptsExact: (raw: string) =>
          raw === liveOutsideConsentResult(descriptor.declaration.name),
      },
    })),
    ...liveSaveDescriptors,
  ],
);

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
  'common-tools-v3': liveOutsideReadCatalog,
  'common-tools-v4': liveConversationReadCatalog,
  'common-tools-v5': liveSearchCatalog,
  // The newer agreement names more kinds of records; the tools are the same.
  'common-tools-v6': liveSearchCatalog,
} satisfies Record<LiveCommonPolicy, unknown>);

/** One catalog per consent version, all with the same reads and saves. The
 * version limits what a read may return; only v5 can add a search. */
export function liveCommonCatalog(policy: LiveCommonPolicy) {
  return catalogs[policy];
}

/** A v3 grant never reaches a v4 read: until the user reviews the v4 transfer
 * scope, such a read answers that it is outside consent. */
export const liveReadOutsideConsent = (
  policy: LiveCommonPolicy,
  name: string,
) =>
  policy === 'common-tools-v3' &&
  conversationReadDeclarations.some(read => read.name === name);
