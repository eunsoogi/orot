import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import type { PersistedMemoryRecord } from '@orot/agent-memory';
import type { SqlDatabase } from '@orot/storage';
import { createChatGPTSelectionOptions } from '../../../providers/selection/options';
import type { RagConversationObserver } from '../../../ragConversation/service';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { createConversationTurnRetention } from '../../../ragConversation/conversationTurnRetention';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import type { ConversationEntryContext } from '../conversationIntent';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import { resumeColdRagConversation } from '../resumeColdRagConversation';
import { localData, memoryRecord } from './featureServiceFixtures';
import {
  mockGroundedPossibilityGeneration,
  possibilityTextResult,
} from './possibilityLiveProviderFixture';
import { publicEvidenceFixture } from './publicWebEvidenceTestSupport';

const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};
const createdAt = '2026-11-16T00:00:00.000Z';
export const defaultPossibilityQuestion =
  '검토할 가능성과 부족한 정보를 설명해 주세요.';
/** Typed words that the app itself routes to a possibility report. */
export const typedPossibilityEntry = {
  intent: 'possibilities',
  entryKey: 'possibilities',
  typedPossibilityReport: true,
} as const satisfies ConversationEntryContext;
/** A stored memory whose kind the app cannot verify, so a read leaves it out. */
export const unreadableMemory = () =>
  ({
    ...memoryRecord(9),
    meta: { kind: 'invalid' },
  }) as unknown as PersistedMemoryRecord;

type Fixture = ReturnType<typeof publicEvidenceFixture>;
type Selected = Fixture['selected'];
export type PossibilityApp = ReturnType<
  Awaited<ReturnType<typeof possibilityServiceFixture>>['app']
>;

/** After a restart there is no new opening: read once, then answer in prose or
 * as a report from whatever checked evidence the request supplies. */
function mockResumedGeneration(generate: jest.Mock, prose: boolean) {
  const report = jest.fn();
  mockGroundedPossibilityGeneration(report);
  report();
  report();
  const read = report();
  generate.mockImplementation(async (request: LanguageModelRequest) => {
    if (!JSON.stringify(request.messages).includes('기억 내용 1')) return read;
    if (!prose) return report(request);
    const ids = request.messages.flatMap(message => {
      try {
        return (
          JSON.parse('content' in message ? String(message.content) : '')
            .evidence ?? []
        ).map((item: { evidenceId: string }) => item.evidenceId);
      } catch {
        return [];
      }
    });
    return possibilityTextResult(
      JSON.stringify({
        type: 'result',
        value: {
          answerKind: 'grounded',
          answer: '저장된 합성 기억을 확인했어요. 진단은 아니에요.',
        },
        citations: ids,
      }),
    );
  });
}

/** The production service, graph, journal and archive over synthetic records.
 * Each app owns what one process owns, so a second one is a restarted app. */
export async function possibilityServiceFixture(
  database: SqlDatabase,
  {
    question = defaultPossibilityQuestion,
    records = [memoryRecord(1)],
    entry = { intent: 'possibilities', entryKey: 'synthetic' },
  }: {
    question?: string;
    records?: readonly PersistedMemoryRecord[];
    entry?: ConversationEntryContext;
  } = {},
) {
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  const artifacts = createConversationArtifactStorage(database);
  const typed = entry.typedPossibilityReport === true;
  const local = localData([...records]);
  local.data.openConversationArtifactStorage = async () => artifacts;
  const app = (
    kind: 'fresh' | 'restarted' = 'fresh',
    select?: (f: Fixture, generate: jest.Mock) => Selected,
  ) => {
    const f = publicEvidenceFixture();
    const generate = jest.fn();
    if (kind === 'fresh') mockGroundedPossibilityGeneration(generate);
    else mockResumedGeneration(generate, typed);
    const [chatGPT] = createChatGPTSelectionOptions('synthetic', [
      { slug: f.selected.modelId, displayName: 'Synthetic ChatGPT' },
    ]);
    const provider: LanguageModelProvider = {
      ...chatGPT!.provider,
      generate,
      searchPublicWeb: f.search,
      stream: undefined,
      capabilities: { ...chatGPT!.provider.capabilities, streaming: false },
    };
    const selected =
      select?.(f, generate) ??
      ({
        ...f.selected,
        provider,
        option: { ...chatGPT!, provider },
      } as Selected);
    const saves: string[] = [];
    const turn = createConversationTurnRetention({
      storage: artifacts,
      sessionId: identity.sessionId,
      turnId: identity.requestId,
      sessionVersion: 0,
      createdAt,
      ...(kind === 'restarted' ? { restored: true as const } : {}),
    });
    const dependencies = {
      selectedAi: async () => selected,
      consent: { ...f.consent, isAuthorizationCurrent: () => true },
      queryConsent: { authorize: async () => 'authorized' as const },
      externalEvidence: {
        search: jest.fn(async () => ({ status: 'empty' as const })),
      },
      loadLocalData: async () => local.data,
      registry: new LocalEvidenceReferenceRegistry(),
      ragRunner: runRagConversationTurn,
    };
    const observer = (
      hooks: Partial<RagConversationObserver>,
    ): RagConversationObserver => ({
      ...(typed ? {} : { inputOrigin: 'shortcut' as const }),
      retentionRequestId: identity.requestId,
      retentionSession: { id: identity.sessionId, version: 0 },
      onTaskStreamEvent: () => {},
      onWorkflowPauseController: () => {},
      async onRetentionCandidate(candidate, signal) {
        try {
          await turn.save(candidate, signal);
          saves.push('saved');
        } catch (error) {
          saves.push((error as Error).message);
          throw error;
        }
      },
      ...hooks,
    });
    return {
      ...f,
      generate,
      dependencies,
      saves,
      turn,
      send: (hooks: Partial<RagConversationObserver> = {}) =>
        createRagConversationService(dependencies)(
          question,
          [],
          f.controller.signal,
          observer({
            openWorkflowContinuation: (owner, reconstruct) =>
              artifacts.openWorkflowContinuation(owner, reconstruct),
            onWorkflowPaused: async () => false,
            ...hooks,
          }),
          entry,
        ),
      resume: () =>
        resumeColdRagConversation({
          database,
          identity,
          dependencies,
          signal: f.controller.signal,
          observer: observer({}),
        }),
    };
  };
  return {
    app,
    artifacts,
    local,
    /** Registers the question once, as the conversation does before a send. */
    async start() {
      await artifacts.createSession(
        identity.sessionId,
        await artifacts.currentGeneration(),
      );
      await artifacts.startRequest({
        ...identity,
        id: identity.requestId,
        question,
        createdAt,
      });
      // A save checks every cited memory against its stored row.
      const memories = new SqlCipherAgentMemoryStorage(database);
      for (const record of records)
        if (record.meta?.kind !== ('invalid' as never))
          await memories.append(record);
    },
    /** Reads through a new storage, as an app that was opened again does. */
    reopened: async () =>
      (await createConversationArtifactStorage(database).read('request'))
        ?.answer,
    savedInput: async () =>
      (await createConversationColdResumeStorage(database).open(identity))
        ?.exactInput,
  };
}

/** Stops the question at the next consent check that matches, then restarts. */
export async function pauseWhen(
  app: PossibilityApp,
  matches: (request: string) => boolean,
) {
  let pause = () => {};
  app.authorize.mockImplementation(async request => {
    if (matches(JSON.stringify(request))) pause();
    return 'authorized';
  });
  return app.send({
    onWorkflowPauseController: value => {
      pause = value;
    },
  });
}
export const isWebConsent = (request: string) =>
  request.includes('public_web_search');
