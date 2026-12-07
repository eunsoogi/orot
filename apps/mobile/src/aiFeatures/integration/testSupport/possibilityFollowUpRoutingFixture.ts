import type {
  JsonObject,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import type { AiFeatureLocalData } from '../localData';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import { reportObservation } from './dailyReportFailureStageFixtures';
import { window } from './healthContextPersistenceFixture';
import { createMountedShortcutRoundTrip } from './mountedShortcutRoundTrip';

function requestEvidence(messages: LanguageModelRequest['messages']) {
  for (const message of messages) {
    if (message.role !== 'user' || typeof message.content !== 'string')
      continue;
    const text = message.content;
    if (text.startsWith('Allowed citation references (')) {
      const ids: string[] = JSON.parse(text.split('\n').at(-1)!);
      if (ids.length === 1) return ids[0];
    }
    if (!text.startsWith('{')) continue;
    const payload = JSON.parse(text) as {
      records?: { evidenceId?: string; content?: string }[];
    };
    const source = payload.records?.find(row =>
      row.content?.startsWith('health_context: '),
    );
    if (source?.evidenceId) return source.evidenceId;
  }
}

const complete = (text: string): LanguageModelResponse => ({
  text,
  finishReason: 'complete',
  toolCalls: [],
});

/** A synthetic model that reads the health context once, then returns the
 * structured possibility report citing it. `finals()` counts those reports. */
export function syntheticPossibilityFollowUpModel() {
  let final = 0;
  let opening = 0;
  const workflow = ({
    messages,
    tools,
  }: Pick<LanguageModelRequest, 'messages'> & {
    tools?: readonly { name: string }[];
  }): LanguageModelResponse => {
    const source = requestEvidence(messages);
    if (source) {
      final++;
      const response: JsonObject = {
        type: 'result',
        value: { answerKind: 'grounded', answer },
        citations: [source],
      };
      return {
        ...complete(JSON.stringify(response)),
        structuredOutput: response,
      };
    }
    if (tools?.some(tool => tool.name === 'local-health-context'))
      return {
        text: '',
        toolCalls: [
          {
            id: 'synthetic-health-context',
            name: 'local-health-context',
            arguments: { window, topics: ['measurements'] },
          },
        ],
        finishReason: 'tool_calls',
      };
    return complete(opening++ % 2 ? 'ALLOW' : '기록을 확인할게요.');
  };
  return { workflow, finals: () => final };
}

/** Mount the conversation and the At a Glance possibility widget over one
 * synthetic archive with one health record. The caller's runner owns runs.
 * The test file mocks `secureDatabase` and `conversationExecutionNative`. */
export async function mountPossibilityFollowUpFeature(
  ragRunner: typeof runRagConversationTurn,
) {
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      const at = '2026-10-02T10:00:00Z';
      if (!(await repository.get('health_observation', reportObservation.id)))
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
      jest
        .mocked(isCurrentLocalAgentMemoryDatabase)
        .mockImplementation(candidate => candidate === database);
      const data: AiFeatureLocalData = {
        ...localData([]).data,
        readHealthContext: createHealthContextReader(database),
        repository: {
          ...localData([]).data.repository,
          readRecord: repository.get.bind(repository),
        },
        openConversationArtifactStorage: async () =>
          createConversationArtifactStorage(database),
      };
      const dependencies = {
        ragRunner,
        loadLocalData: async () => data,
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    },
    { archiveOwner: true, overview: true },
  );
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  return feature;
}
