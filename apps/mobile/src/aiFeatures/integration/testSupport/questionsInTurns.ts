import type { AiFeatureLocalData } from '../localData';
import type { EvidenceReference } from '@orot/agent-runtime';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { setupConversationArtifactSchema } from '../../../storage/conversationArtifactSchema';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { openLocalStorage } from '../../../storage/secureDatabase';
import { syntheticObservation } from '../../../storage/testSupport/conversationToolLoadFixture';
import { deleteSource } from '../../../storage/testSupport/questionsOverDeletedRecord';
import {
  citedDocument,
  citedRecords,
} from '../../../storage/testSupport/recordsForVisitQuestions';
import { generated } from '../../../storage/testSupport/savedResearchOverOneRecord';
import {
  openMemory,
  saveQuestion,
  type Opened,
} from '../../../storage/testSupport/savedVisitQuestion';
import { setupVisitQuestionPeriods } from '../../../storage/visitQuestionPeriods';
import { fingerprint } from '../evidenceUtils';
import { rankFirst } from './rankFirst';
import { markDeleted } from './deletionMarks';
import type { FileTurnModel } from './selectedFileTurnModels';
import { viewConversation } from './viewAnswerFixture';
import { viewFixtures } from './viewAnswerRecords';

type Conversation = Awaited<ReturnType<typeof viewConversation>>;
/** The ID of the question, which no request holds, and words of its text. */
const marker = 'Markerquestion';
const words = '기록을 진료에서 어떻게 확인';
// A plain search of the records names no view.
const search = 'plain-search';

/** An answer that the app saved over the document. */
async function answerOverDocument({ database, records }: Conversation) {
  const [id, sessionId] = ['earlier-answer', 'earlier-session'];
  const storage = createConversationArtifactStorage(database);
  await storage.createSession(sessionId, await storage.currentGeneration());
  const span = `${citedDocument}-span`;
  const revision = fingerprint(await records.get('evidence_span', span));
  const reference: EvidenceReference = {
    ...{ sourceKind: 'personal_record', sourceId: citedDocument },
    ...{ evidenceId: span, sourceRevision: revision },
    ...{ evidenceRevision: revision, effectiveTime: null },
    locator: { kind: 'text_range', startOffset: 0, endOffset: 15 },
    reviewState: 'unreviewed',
  };
  const createdAt = new Date().toISOString();
  const turn = { id, sessionId, question: 'Synthetic', createdAt };
  await storage.startRequest({ ...turn, sessionVersion: 0 });
  await storage.append({
    ...{ ...turn, answer: 'Synthetic answer', status: 'complete' },
    ...{ providerId: 'synthetic', modelId: 'synthetic' },
    sources: [
      { reference, records: [{ kind: 'evidence_span', id: span, revision }] },
    ],
    citations: [reference],
  } as never);
  return generated(
    ...(['generated_conversation', id, 'conversation_turn'] as const),
    await storage.read(id),
  ).reference;
}

const deleteDocument = async (c: Conversation, stop: boolean) => {
  const { database, records: repository } = c;
  await deleteSource({ database, repository }, citedDocument, stop);
  jest.mocked(openLocalStorage).mockResolvedValue(repository);
};
const measured = ['health_observation', syntheticObservation.id] as const;

/** What the question rests on, and the two states of a deletion of it. */
export const restingOn = {
  'an answer built on a document': {
    async cite(c: Conversation, opened: Opened) {
      await citedRecords['an excerpt of a document']!.store!(opened);
      return { ...(await answerOverDocument(c)), content: 'Synthetic' };
    },
    stop: (c: Conversation) => deleteDocument(c, true),
    finish: (c: Conversation) => deleteDocument(c, false),
  },
  'a health period': {
    cite: (_: Conversation, opened: Opened) =>
      citedRecords['a health period']!.cite(opened),
    stop: ({ database }: Conversation) =>
      markDeleted(
        ...([database, 'agent_memory_removed_sources'] as const),
        ...([measured[1], measured[0]] as const),
      ),
    finish: ({ records }: Conversation) => records.delete(...measured),
  },
};

/** Save one question, let `change` happen, and ask a model of this kind. */
export async function askAfter(
  kind: FileTurnModel,
  basis: keyof typeof restingOn,
  change: 'nothing' | 'stop' | 'finish',
) {
  Object.assign(viewFixtures, {
    [search]: { arguments: { query: marker, view: undefined } },
  });
  const conversation = await viewConversation(kind);
  const { database, records: repository } = conversation;
  try {
    await (await openMemory(database)).close();
    // In the order of the app's own start.
    await database.transaction(setupVisitQuestionPeriods);
    await database.transaction(setupConversationArtifactSchema);
    const data = createLocalEvidenceData(database) as AiFeatureLocalData;
    const opened = { database, repository, data };
    const source = await restingOn[basis].cite(conversation, opened);
    const saved = await saveQuestion(opened, {
      ...{ id: marker, source, validate: async () => true },
    });
    if (change !== 'nothing') await restingOn[basis][change](conversation);

    const app = await conversation.launch();
    // The app gives the turn the saved memories as well.
    const loadMemoryRecords = () =>
      new SqlCipherAgentMemoryStorage(database).listRecords();
    Object.assign(app.data, { loadMemoryRecords });
    rankFirst(app.data.rag, words);
    const { read, requests } = await app.askView({
      ...{ tool: 'local-personal-records', view: search },
    });
    app.store.dispose();
    return {
      ...{ saved, read, error: app.session().error },
      requests: requests.length,
      sentQuestion: requests.some(text => text.includes(words)),
      remembered: (await loadMemoryRecords()).some(({ text }) =>
        text.includes(words),
      ),
    };
  } finally {
    Reflect.deleteProperty(viewFixtures, search);
    await conversation.close();
  }
}
