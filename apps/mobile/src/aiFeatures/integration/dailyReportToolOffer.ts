import { nativeToolParameterSchema } from '@orot/agent-runtime';
import type { JsonObject, ToolDefinition } from '@orot/model-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  readOutsideConsent,
  type DeclaredResultTool,
} from '../../conversationTools/declaredToolResults';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../../conversationTools/conversationToolOffer';
import {
  localQueryDefinition,
  queryInput,
} from '../../conversationTools/evidenceSearchQuery';
import { parseHealthContextToolInput } from '../../conversationTools/healthContextTool';
import {
  healthContextToolDefinition,
  withNativeHealthDayMinimum,
} from '../../conversationTools/healthContextToolDefinition';
import { parseConversationArtifactInput } from './conversationArtifactInput';
import { pagedArtifactQuerySchema } from './pagedArtifactPresentation';

/** Reads covered by existing Daily Summary remote consent (`daily-report-analysis-v2`
 * and its calendar/meal variants). Imported medical documents, reviewed memory,
 * saved artifacts, and external search are outside that remote grant. */
export const DAILY_REMOTE_READ_CONSENT = Object.freeze([
  appDataReads.health,
  appDataReads.personal,
] as const);

/** On-device reads available without an interactive link-consent session. */
export const DAILY_ON_DEVICE_BASE_READ_CONSENT = Object.freeze([
  appDataReads.health,
  appDataReads.personal,
  appDataReads.documents,
] as const);

export interface DailyReportToolOfferInput {
  readonly toolCalling: boolean;
  readonly onDevice: boolean;
  readonly remoteProcessing: boolean;
  readonly hasLinks?: boolean;
  readonly boundScope?: string;
  readonly nativeToolIntegerMinimum?: boolean;
}

/**
 * Describes a Daily Summary generation request as facts for the shared
 * `#3938` tool builder. Daily Summary has no finalized user statement, so save
 * actions are excluded by `finalized-user-request`. No existing consent covers
 * Daily Summary plus a search recipient, so `searchConsent` is empty. Every
 * read is offered; what the report's consent covers is decided at the call.
 */
export function describeDailyReportToolRequest(
  input: DailyReportToolOfferInput,
): ConversationToolRequest {
  return {
    feature: 'daily-summary',
    model: {
      toolCalling: input.toolCalling,
      onDevice: input.onDevice,
    },
    searchConsent: [],
    contains: [
      'health-context-source',
      'summary-catalog',
      'conversation-catalog',
      'research-catalog',
      'artifact-catalog',
    ],
    ...(input.boundScope ? { boundScope: input.boundScope } : {}),
  };
}

/** Whether this report's consent covers a read. An on-device report asks for
 * each linked read itself, so a link session covers them all here. */
function dailyReadCovered(input: DailyReportToolOfferInput, id: string) {
  if (!input.remoteProcessing && input.hasLinks) return true;
  const covered: readonly string[] = input.remoteProcessing
    ? DAILY_REMOTE_READ_CONSENT
    : DAILY_ON_DEVICE_BASE_READ_CONSENT;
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

/** The declared result of each offered read that this report cannot run. */
export type DailyDeclaredResults = ReadonlyMap<
  string,
  DeclaredResultTool['result']
>;

type NamedDefinition = ToolDefinition & { readonly id: string };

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
      description: health.description,
      inputSchema: health.inputSchema,
    },
    {
      id: appDataReads.personal,
      name: appDataReads.personal,
      description: personal.description,
      inputSchema: personal.inputSchema,
    },
    {
      id: appDataReads.memory,
      name: appDataReads.memory,
      description: memory.description,
      inputSchema: memory.inputSchema,
    },
    {
      id: appDataReads.documents,
      name: appDataReads.documents,
      description:
        'Browse imported medical documents by topic or title. Only confirmed exam dates establish timing. Keep undated excerpts separate from trends.',
      inputSchema: personal.inputSchema,
    },
    {
      id: appDataReads.generated,
      name: appDataReads.generated,
      description:
        'Find previously saved AI summaries, daily reports, or disease possibilities. These are historical generated interpretations, not verified medical facts.',
      inputSchema: pagedArtifactQuerySchema(),
    },
    {
      id: appDataReads.conversation,
      name: appDataReads.conversation,
      description:
        'Find previously saved conversation answers for the report day. These are historical AI answers, not independent clinical facts.',
      inputSchema: pagedArtifactQuerySchema(),
    },
    {
      id: appDataReads.research,
      name: appDataReads.research,
      description:
        'Find previously saved local research records for the report day. No live web or literature search is performed.',
      inputSchema: pagedArtifactQuerySchema(),
    },
    {
      id: appDataReads.personalSource,
      name: appDataReads.personalSource,
      description:
        'Follow a source evidenceId disclosed by a saved AI result. The original source is revalidated before it is returned.',
      inputSchema: artifactSourceSchema(),
    },
    {
      id: appDataReads.memorySource,
      name: appDataReads.memorySource,
      description:
        'Follow a source evidenceId disclosed by a saved AI result. The original reviewed memory is revalidated before it is returned.',
      inputSchema: artifactSourceSchema(),
    },
  ];
  const definitions: ToolDefinition[] = offer
    .select(candidates)
    .map(({ id, name, description, inputSchema }) => ({
      name,
      description,
      inputSchema: nativeToolParameterSchema(
        inputSchema,
        Boolean(input.nativeToolIntegerMinimum && id === appDataReads.health),
      ),
    }));
  const declaredResults: DailyDeclaredResults = new Map(
    offer
      .select(candidates)
      .filter(({ id }) => !dailyReadCovered(input, id))
      .flatMap(tool => readOutsideConsent(tool) ?? [])
      .map(({ id, result }) => [id, result] as const),
  );
  return { offer, definitions, declaredResults };
}
