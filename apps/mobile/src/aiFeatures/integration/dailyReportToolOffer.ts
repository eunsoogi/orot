import { conversationToolDescriptions } from '../../conversationTools/conversationToolDeclarations';
import { nativeToolParameterSchema } from '@orot/agent-runtime';
import type { JsonObject, ToolDefinition } from '@orot/model-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import type { DeclaredResultTool } from '../../conversationTools/declaredToolResults';
import { unboundToolResults } from '../../conversationTools/offeredToolCompletion';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../../conversationTools/conversationToolOffer';
import {
  localQueryDefinition,
  queryInput,
} from '../../conversationTools/evidenceSearchQuery';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextToolInput';
import {
  healthContextToolDefinition,
  withNativeHealthDayMinimum,
} from '../../conversationTools/healthContextToolDefinition';
import { parseConversationArtifactInput } from './conversationArtifactInput';
import { pagedArtifactQuerySchema } from './pagedArtifactPresentation';

/** Reads covered by the older Daily Summary consent (`daily-report-analysis-v2`
 * and its calendar/meal variants). Imported medical documents, reviewed memory,
 * saved artifacts, and external search are outside that grant. */
export const DAILY_REMOTE_READ_CONSENT = Object.freeze([
  appDataReads.health,
  appDataReads.personal,
] as const);

/** All same-day reads covered when no transfer consent is required or when the
 * wider v3 Daily Summary consent is active. */
export const DAILY_ALL_READ_CONSENT = Object.freeze([
  appDataReads.health,
  appDataReads.personal,
  appDataReads.memory,
  appDataReads.documents,
  appDataReads.generated,
  appDataReads.conversation,
  appDataReads.research,
  appDataReads.personalSource,
  appDataReads.memorySource,
] as const);

export interface DailyReportToolOfferInput {
  readonly toolCalling: boolean;
  /** Whether the active consent covers the five wider Daily Summary read kinds
   * (always true when data stays on the device, or with a v3 remote grant). */
  readonly extendedReadConsent: boolean;
  readonly boundScope?: string;
  readonly nativeToolIntegerMinimum?: boolean;
}

/**
 * Describes a Daily Summary generation request for the shared `#3938` tool
 * builder. No existing consent covers Daily Summary plus a search recipient,
 * so `searchConsent` is empty. Every read and save is offered; what the
 * report's consent covers, and that it has nothing to save, is answered at
 * the call.
 */
export function describeDailyReportToolRequest(
  input: DailyReportToolOfferInput,
): ConversationToolRequest {
  return {
    feature: 'daily-summary',
    model: { toolCalling: input.toolCalling },
    searchConsent: [],
    ...(input.boundScope ? { boundScope: input.boundScope } : {}),
  };
}

/** Whether this report's consent covers a read. Decided strictly by consent
 * coverage, never by where the model runs. */
function dailyReadCovered(input: DailyReportToolOfferInput, id: string) {
  const covered: readonly string[] = input.extendedReadConsent
    ? DAILY_ALL_READ_CONSENT
    : DAILY_REMOTE_READ_CONSENT;
  return covered.includes(id);
}

function artifactSourceSchema(): JsonObject {
  return {
    type: 'object',
    additionalProperties: false,
    required: ['evidenceId'],
    properties: {
      evidenceId: {
        type: 'string',
        description: 'A disclosed source ID: e followed by 1 to 12 digits.',
      },
    },
  };
}

export function parseDailyArtifactSourceInput(
  value: unknown,
): JsonObject | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    return undefined;
  const record = value as Record<string, unknown>;
  if (
    Object.keys(record).length !== 1 ||
    typeof record.evidenceId !== 'string' ||
    !/^e\d{1,12}$/u.test(record.evidenceId)
  )
    return undefined;
  return { evidenceId: record.evidenceId };
}

/** Parse tool arguments using each shared read's canonical parser. */
export function parseDailyReportToolCall(
  name: string,
  args: unknown,
): JsonObject | undefined {
  switch (name) {
    case appDataReads.health:
      return parseHealthContextToolInput(args, false, false);
    case appDataReads.personal:
    case appDataReads.documents:
    case appDataReads.memory:
      return queryInput(args, false);
    case appDataReads.generated:
    case appDataReads.conversation:
    case appDataReads.research:
      return parseConversationArtifactInput(args);
    case appDataReads.personalSource:
    case appDataReads.memorySource:
      return parseDailyArtifactSourceInput(args);
    default:
      return undefined;
  }
}

/** The declared result of each offered tool that this report cannot run. */
export type DailyDeclaredResults = ReadonlyMap<
  string,
  DeclaredResultTool['result']
>;

type NamedDefinition = ToolDefinition & {
  readonly id: string;
  readonly description: string;
};

/** Build the Daily Summary tool list exclusively through `offerConversationTools`
 * using the shared IDs and shared input schemas (zero Daily-only `{ index }` tools). */
export function offerDailyReportTools(input: DailyReportToolOfferInput) {
  const offer = offerConversationTools(describeDailyReportToolRequest(input));
  if (!input.toolCalling)
    return {
      offer,
      definitions: [] as readonly ToolDefinition[],
      declaredResults: new Map() as DailyDeclaredResults,
    };
  const healthBase = healthContextToolDefinition('disease', false);
  const health = input.nativeToolIntegerMinimum
    ? withNativeHealthDayMinimum({
        ...healthBase,
        parseInput: value => parseHealthContextToolInput(value, false, false),
        search: async () => ({ items: [], coverage: [], conflicts: [] }),
      })
    : healthBase;
  const personal = localQueryDefinition('personal_record', false);
  const memory = localQueryDefinition('reviewed_memory', false);
  const candidates: readonly NamedDefinition[] = [
    {
      id: appDataReads.health,
      name: appDataReads.health,
      description: conversationToolDescriptions[appDataReads.health],
      inputSchema: health.inputSchema,
    },
    {
      id: appDataReads.personal,
      name: appDataReads.personal,
      description: conversationToolDescriptions[appDataReads.personal],
      inputSchema: personal.inputSchema,
    },
    {
      id: appDataReads.memory,
      name: appDataReads.memory,
      description: conversationToolDescriptions[appDataReads.memory],
      inputSchema: memory.inputSchema,
    },
    {
      id: appDataReads.documents,
      name: appDataReads.documents,
      description: conversationToolDescriptions[appDataReads.documents],
      inputSchema: personal.inputSchema,
    },
    {
      id: appDataReads.generated,
      name: appDataReads.generated,
      description: conversationToolDescriptions[appDataReads.generated],
      inputSchema: pagedArtifactQuerySchema(),
    },
    {
      id: appDataReads.conversation,
      name: appDataReads.conversation,
      description: conversationToolDescriptions[appDataReads.conversation],
      inputSchema: pagedArtifactQuerySchema(),
    },
    {
      id: appDataReads.research,
      name: appDataReads.research,
      description: conversationToolDescriptions[appDataReads.research],
      inputSchema: pagedArtifactQuerySchema(),
    },
    {
      id: appDataReads.personalSource,
      name: appDataReads.personalSource,
      description: conversationToolDescriptions[appDataReads.personalSource],
      inputSchema: artifactSourceSchema(),
    },
    {
      id: appDataReads.memorySource,
      name: appDataReads.memorySource,
      description: conversationToolDescriptions[appDataReads.memorySource],
      inputSchema: artifactSourceSchema(),
    },
  ];
  const declared = unboundToolResults(
    offer,
    candidates.filter(({ id }) => dailyReadCovered(input, id)),
    {
      outsideConsent: id => !dailyReadCovered(input, id),
      definitions: candidates,
    },
  );
  const listed = [
    ...candidates,
    ...declared.filter(({ id }) => !candidates.some(tool => tool.id === id)),
  ];
  const definitions: ToolDefinition[] = offer
    .select(listed)
    .map(({ id, description, inputSchema }) => ({
      name: id,
      description,
      inputSchema: nativeToolParameterSchema(
        inputSchema,
        Boolean(input.nativeToolIntegerMinimum && id === appDataReads.health),
      ),
    }));
  const declaredResults: DailyDeclaredResults = new Map(
    declared.map(({ id, result }) => [id, result] as const),
  );
  return { offer, definitions, declaredResults };
}
