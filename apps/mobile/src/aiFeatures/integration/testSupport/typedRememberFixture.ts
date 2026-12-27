import { createManualHistoryRepository } from '@orot/storage';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { currentModelOwner } from './currentModelOwner';
import { healthContextFixture } from './healthContextPersistenceFixture';
import { rememberingModel } from './rememberingModel';
import { standingAuthoredRoutineGraphFixture } from './standingAuthoredRoutineGraphFixture';

const session = { id: 'typed-session', version: 0 };

/** One typed message through the shipping integration and service. The model
 * is synthetic: it proposes `statement`, or only replies without one. */
export async function typedRemember(
  providerId: string,
  options: {
    question: string;
    statement?: string;
    consent?: false;
    decline?: true;
    /** The automatic-save setting is on for a routine the user states. */
    automaticSave?: true;
    /** The proof an already mounted conversation gave this send. */
    owner?: RagConversationObserver['templateProposalOwner'];
    /** The conversation was opened from this Daily Summary. */
    dailySummary?: true;
  },
) {
  const f = await healthContextFixture();
  try {
    const { question } = options;
    const storage = createConversationArtifactStorage(f.database);
    await storage.createSession(session.id, await storage.currentGeneration());
    const request = {
      sessionId: session.id,
      sessionVersion: session.version,
      createdAt: '2035-01-01T00:00:00.000Z',
      question,
    };
    const requestId = 'typed-request';
    await storage.startRequest({ id: requestId, ...request });
    const setting = await standingAuthoredRoutineGraphFixture(
      f.database,
      options.automaticSave ? 'standing-success' : 'standing-opted-out',
      { requestId, ...request },
    );
    const { sendRagMessage, steps, offered, search, model } = rememberingModel({
      ...options,
      providerId,
      database: f.database,
      storage,
    });
    const confirm = jest.fn(async (preview: string) => {
      steps.push(`confirm: ${preview}`);
      return !options.decline;
    });
    const observer: RagConversationObserver = {
      ...setting.observer,
      inputOrigin: 'composer',
      suppressContextualOpening: true,
      retentionSession: session,
      retentionRequestId: requestId,
      expectedConversationModel: { ...model, isCurrent: () => true },
      templateProposalOwner:
        'owner' in options ? options.owner : currentModelOwner(model),
      confirmHistorySave: confirm,
      ...(options.dailySummary && {
        reportBookmark: {
          artifactId: 'synthetic-daily-summary',
          kind: 'daily-report' as const,
          lease: session,
          current: () => true,
        },
      }),
    };
    const outcome = await sendRagMessage(
      question,
      [],
      new AbortController().signal,
      observer,
    );
    const notes = createManualHistoryRepository(f.database);
    return {
      outcome,
      steps,
      offered,
      searches: search.mock.calls.length,
      saved: (await notes.list()).map(note => note.details),
      evidence: await notes.listEvidence(),
    };
  } finally {
    f.close();
  }
}
