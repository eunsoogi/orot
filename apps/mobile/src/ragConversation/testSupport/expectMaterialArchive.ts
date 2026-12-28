import '../../../test-support/mocks/unlockedDevice';
import { presentEvidenceSource } from '../../aiFeatures/integration/evidenceSourcePresentation';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import type { SqlDatabase } from '@orot/storage';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../storage/symptomSummaryStorage';
import { createLocalEvidenceData } from '../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createSummaryArtifactDiscovery } from '../../aiFeatures/integration/summaryArtifactDiscovery';
import { localData } from '../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { createRagConversationService } from '../../aiFeatures/integration/ragConversationService';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { publicEvidenceFixture } from '../../aiFeatures/integration/testSupport/publicWebEvidenceTestSupport';
import { runRagConversationTurn } from '../service';
import type { generatedMaterialSelection } from '../generatedMaterialSelection';
type Catalog = NonNullable<
  Awaited<ReturnType<typeof generatedMaterialSelection>>
>;

export function materialArchiveData(database: SqlDatabase) {
  const storage = createConversationArtifactStorage(database);
  const fixture = localData([]);
  const { data } = fixture;
  Object.assign(data, createLocalEvidenceData(database), {
    repository: createLocalHealthEvidenceRepository(database),
  });
  data.openConversationArtifactStorage = async () => storage;
  data.summaryArtifactDiscovery = async registry =>
    createSummaryArtifactDiscovery({
      database,
      storage: createSymptomSummaryStorage(database),
      registry,
      data,
    });
  data.conversationArtifactDiscovery = async registry =>
    createConversationArtifactDiscovery({ database, storage, registry, data });
  return fixture;
}

export function materialArchiveGeneration(answer = '저장된 자료') {
  return jest.fn(async (request: LanguageModelRequest) => {
    const alias = JSON.stringify(request.messages).match(
      /\\"evidenceId\\":\\"(e\d+)\\"/,
    )?.[1];
    return alias
      ? providerSuccess({
          text: JSON.stringify({
            type: 'result',
            value: { answerKind: 'prior_output', answer },
            citations: [alias],
          }),
          finishReason: 'complete' as const,
          toolCalls: [],
        })
      : providerSuccess({
          text: '',
          finishReason: 'tool_calls' as const,
          toolCalls: [
            {
              id: 'pick',
              name: 'local-generated-artifacts',
              arguments: { query: 'selected' },
            },
          ],
        });
  });
}

/** The production conversation service with a synthetic model. A test may
 * change the model between requests. */
export function materialConversationService({
  fake,
  data,
  generate,
  model = { recipient: fake.selected.recipient, toolCalling: true },
  ragRunner = runRagConversationTurn,
}: {
  fake: ReturnType<typeof publicEvidenceFixture>;
  data: ReturnType<typeof materialArchiveData>['data'];
  generate: ReturnType<typeof materialArchiveGeneration>;
  model?: { recipient: string; toolCalling: boolean };
  ragRunner?: typeof runRagConversationTurn;
}) {
  return createRagConversationService({
    consent: {
      ...fake.consent,
      isAuthorizationCurrent: () => true,
      subscribeAuthorizationInvalidation: () => () => {},
    },
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: jest.fn() },
    loadLocalData: async () => data,
    selectedAi: async () => ({
      ...fake.selected,
      recipient: model.recipient,
      provider: {
        ...fake.selected.provider,
        generate,
        capabilities: {
          ...fake.selected.provider.capabilities,
          toolCalling: model.toolCalling,
          streaming: false,
          structuredOutput: false,
        },
      },
    }),
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner,
  });
}

export async function expectMaterialArchive(
  database: SqlDatabase,
  selection: NonNullable<Awaited<ReturnType<Catalog['pick']>>>,
  retire: () => void,
) {
  const parent = selection.identity();
  const preview = JSON.parse((await selection.read())!.content);
  const expected =
    preview.questions?.[0]?.questionText ??
    preview.sections?.[0]?.summary ??
    preview.sections?.[0]?.content;
  expect(expected).toBeTruthy();
  const { data } = materialArchiveData(database);
  const storage = await data.openConversationArtifactStorage!();
  const fake = publicEvidenceFixture();
  const signal = fake.controller.signal;
  const sessionId = 'archive-' + parent.type;
  const id = 'answer-' + sessionId;
  const createdAt = '2090-01-01T00:00:00.000Z';
  const question = '선택한 이전 결과를 보여 주세요.';
  await storage.createSession(sessionId, await storage.currentGeneration());
  await storage.startRequest({
    id,
    sessionId,
    sessionVersion: 0,
    createdAt,
    question,
  });
  const generate = materialArchiveGeneration();
  const send = materialConversationService({ fake, data, generate });
  const writes: unknown[] = [];
  const result = await send(question, [], signal, {
    inputOrigin: 'composer',
    retentionSession: { id: sessionId, version: 0 },
    retentionRequestId: id,
    retentionRequestCreatedAt: createdAt,
    selectedMaterial: {
      ...selection,
      signal,
      isCurrent: () => !signal.aborted,
      confirm: async () => true,
    },
    onRetentionCandidate: async candidate => {
      try {
        await storage.append({
          ...candidate,
          id,
          sessionId,
          createdAt,
          status: 'complete',
        });
      } catch (error) {
        writes.push(error);
        throw error;
      }
    },
  });
  expect(writes).toEqual([]);
  expect(result).toMatchObject({
    status: 'answer',
    committedRecordingCitations: {
      citations: [{ kind: 'generated_artifact' }],
    },
  });
  expect(generate).toHaveBeenCalledTimes(2);
  if (result.status !== 'answer' || !result.committedRecordingCitations)
    throw Error('Missing citation');
  const { target } = result.committedRecordingCitations;
  retire();
  expect(await selection.recheck()).toBe(false);
  const archive = createArchivedCitationService(
    async () => materialArchiveData(database).data,
  );
  const opened = await archive.resolve(target, 0, signal);
  expect(opened?.kind).toBe('detail');
  if (opened?.kind !== 'detail') throw Error('Missing detail');
  expect(opened.reference).toMatchObject({
    sourceId: parent.sourceId,
    sourceRevision: parent.revision,
  });
  const detail = await archive.read(opened.owner, opened.reference, signal);
  expect(detail).toMatchObject({
    status: 'available',
    document: {
      sourceKind: 'generated_artifact',
      metadata: {
        id: parent.sourceId,
        type: parent.type,
        revision: parent.revision,
      },
    },
  });
  if (detail.status !== 'available') throw Error('No saved document');
  const displayed = JSON.stringify(presentEvidenceSource(detail.document));
  expect(displayed).toContain(expected);
  if (preview.questions) {
    for (const { questionText, rationale } of preview.questions) {
      expect(displayed).toContain(questionText);
      expect(displayed).toContain(rationale);
    }
    const ordinary = await data.conversationArtifactDiscovery!(
      new LocalEvidenceReferenceRegistry(),
    );
    expect((await ordinary.read(parent.sourceId, signal))?.content.answer).toBe(
      'Previously committed synthetic answer',
    );
    expect(await ordinary.read(id, signal, true)).toBeNull();
    expect(displayed).not.toContain('Previously committed synthetic answer');
  }
  await expect(
    archive.resolve({ ...target, sessionVersion: 99 }, 0, signal),
  ).rejects.toThrow('Conversation is unavailable.');
  expect(
    await archive.read(
      opened.owner,
      { ...opened.reference, sourceRevision: 'changed' },
      signal,
    ),
  ).toEqual({ status: 'unavailable' });
}

export async function commitAndNotifyPatternDeletion(
  database: SqlDatabase,
  id: string,
) {
  await database.execute('DELETE FROM conversation_artifacts WHERE id = ?', [
    id,
  ]);
  notifyLocalSourceDeleted('local', new Set([id]), {
    removedCatalogArtifactId: id,
    catalogRemoval: true,
  });
}
