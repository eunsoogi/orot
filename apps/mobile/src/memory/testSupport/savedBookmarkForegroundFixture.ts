import type { SqlDatabase } from '@orot/storage';
import { createNavigationController } from '../../navigation/navigationController';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { bindSavedMemoryDatabase } from '../savedMemoryReturn';
import type { SavedMemory } from '../unifiedSavedMemories';
import { openSavedGeneratedReportReferences } from '../openSavedGeneratedReportReferences';
import { readSavedBookmarkRemovalCatalog } from '../savedBookmarkRemoval';
import { t } from '../../i18n';

export function bookmarkLoader(
  database: SqlDatabase,
  kind: 'answer' | 'report' | 'daily',
) {
  const owner = () => isCurrentLocalAgentMemoryDatabase(database);
  const storage = createConversationArtifactStorage(
    database,
    isCurrentLocalAgentMemoryDatabase,
  );
  jest
    .mocked(openSavedGeneratedReportReferences)
    .mockImplementation(async current => {
      if (!owner() || current?.() === false)
        throw new Error('The synthetic owner retired');
      return {
        ...storage,
        isCurrentDatabase: owner,
        listSavedBookmarkRemovalCatalog: selected =>
          readSavedBookmarkRemovalCatalog(
            database,
            owner,
            storage.listSavedGeneratedReportReferences,
            storage.listSavedConversationAnswers,
            selected,
          ),
      };
    });
  const admitted: Promise<SavedMemory[]>[] = [];
  const load = jest.fn(() => {
    const read = (async () => {
      const rows: SavedMemory[] =
        kind === 'answer'
          ? (await storage.listSavedConversationAnswers()).map(ref => ({
              id: 'conversation-answer:' + ref.artifactId,
              artifactId: ref.artifactId,
              sourceKind: 'saved_conversation_answer',
              text: t('historyDisplay.answerMemoryTitle'),
              createdAt: Date.parse(ref.savedAt),
            }))
          : (await storage.listSavedGeneratedReportReferences()).map(ref => ({
              id: 'generated-report:' + ref.artifactId,
              artifactId: ref.artifactId,
              sourceKind: 'saved_generated_report',
              reportKind: ref.reportKind,
              text: t(
                ref.reportKind === 'health_summary'
                  ? 'savedMemory.generatedReportHealthSummary'
                  : 'savedMemory.generatedReportDaily',
              ),
              createdAt: Date.parse(ref.savedAt),
            }));
      bindSavedMemoryDatabase(rows, owner);
      return rows;
    })();
    admitted.push(read);
    return read;
  });
  return { owner, load, admitted, storage };
}

export async function seedAnswer(database: SqlDatabase, answer: string) {
  const storage = createConversationArtifactStorage(database);
  const original = {
    id: 'synthetic-saved-answer',
    sessionId: 'synthetic-answer-owner',
    sessionVersion: 0,
    createdAt: '2026-11-25T00:00:00.000Z',
    question: 'Synthetic question',
  };
  await storage.createSession(
    original.sessionId,
    await storage.currentGeneration(),
  );
  await storage.startRequest(original);
  await storage.append({
    ...original,
    providerId: 'synthetic',
    modelId: 'synthetic',
    answer,
    status: 'complete',
    sources: [],
  });
  const currentRequestId = 'synthetic-answer-request';
  await storage.startRequest({
    ...original,
    id: currentRequestId,
    createdAt: '2026-11-25T00:00:01.000Z',
  });
  const prepared = await storage.prepareAnswerMemory({
    id: original.id,
    owner: { id: original.sessionId, version: 0 },
    currentRequestId,
    current: () => true,
  });
  expect(await prepared?.commit()).toBe(true);
  return {
    memoryId: 'conversation-answer:' + original.id,
    sessionId: original.sessionId,
  };
}

export function detailRoute() {
  const controller = createNavigationController(
    'memory' as 'memory' | 'detail',
  );
  const target = controller.push('detail')!;
  return {
    isCurrent: () =>
      controller.getSnapshot().currentRoute.key === target.key &&
      !controller.getSnapshot().isTransitioning,
    isRetained: () =>
      controller.getSnapshot().routes.some(route => route.key === target.key),
    subscribe: controller.subscribe,
  };
}
