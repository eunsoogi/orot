import '../testSupport/remoteConversationKeychain';
import type { SqlDatabase } from '@orot/storage';
import { currentMedicalDocumentGeneration } from '../../../medicalDocuments/medicalDocumentLifecycle';
import type { ConversationSubmittedInput } from '../../../ragConversation/conversationSubmittedInput';
import { createConversationTurnRetention } from '../../../ragConversation/conversationTurnRetention';
import {
  answersBefore,
  places,
  type ClosingReason,
} from '../../../storage/testSupport/closedAnswers';
import * as coldServices from '../coldConversationServices';
import { createConversationPhotoInputValidator } from '../conversationPhotoInputValidation';
import * as photoService from '../conversationPhotoService';
import { evidenceConsentScope } from '../evidenceConsentScope';
import {
  conversationAnswer,
  conversationServices,
  selectSyntheticModel,
  selectableModels,
  turnsIn,
  type SelectableModel,
} from '../testSupport/closedAnswerRoutes';
import { installPhotoOriginalBridge } from '../testSupport/conversationNativeFixtures';

const lookup = 'local-conversation-artifacts';
const question = '지난번 답을 알려 주세요.';
const createdAt = '2026-12-01T00:30:00.000Z';
const lease = { id: 'elsewhere', version: 0 };
const { signal } = new AbortController();
const factory = coldServices.createColdConversationServices;
type Selected = Parameters<
  typeof photoService.prepareConversationPhoto
>[0]['selected'];

/** The app runs one transaction at a time on its connection. */
function serialTransactions(db: SqlDatabase) {
  const run = db.transaction.bind(db);
  let last: Promise<unknown> = Promise.resolve();
  db.transaction = work => {
    const next = last.then(() => run(work));
    last = next.catch(() => {});
    return next;
  };
}

const photoOf = (selected: Selected): ConversationSubmittedInput => ({
  schemaVersion: 1,
  inputRevision: 1,
  sessionId: lease.id,
  requestId: 'pending',
  question,
  ocr: {
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: selected.recipient,
    remoteProcessing: selected.remoteProcessing,
    consentScope: evidenceConsentScope({
      purpose: 'record_conversation',
      generatedArtifacts: true,
      external: true,
      publicWeb: Boolean(
        selected.remoteProcessing && selected.provider.searchPublicWeb,
      ),
      photo: true,
    }),
    source: {
      id: '12345678-1234-4234-8234-123456789abc',
      contentHash: `sha256:${'a'.repeat(64)}`,
    },
    deletionGeneration: 0,
    sections: [
      { id: 'section', text: 'synthetic OCR', startOffset: 0, endOffset: 13 },
    ],
  },
});

/** A question that looks up the earlier answers and stops before its reply.
 * Then the app restarts and the person taps Continue. */
async function pausedAfterLookup(
  model: SelectableModel,
  reason: ClosingReason,
  photo: boolean,
) {
  const f = await answersBefore(reason);
  serialTransactions(f.db);
  let pause = () => {};
  let asked = false;
  const { bodies, restore } = await selectSyntheticModel(model, body => {
    if (asked || !body.includes(lookup)) return conversationAnswer;
    asked = true;
    pause();
    return { id: 'call_1', name: lookup, arguments: { query: 'ANSWER-OWN' } };
  });
  jest
    .spyOn(coldServices, 'createColdConversationServices')
    .mockImplementation(d => factory(d, async () => f.db));
  const native = photo ? installPhotoOriginalBridge() : undefined;
  const services = () =>
    conversationServices(f, {
      validateConversationPhotoInput: createConversationPhotoInputValidator(
        f.storage,
      ),
    });
  const photoInput = (submitted: ConversationSubmittedInput) => ({
    submitted,
    stagingGeneration: currentMedicalDocumentGeneration(),
    confirm: async () => true,
  });
  const submitted = photo ? photoOf(await selectedModel()) : undefined;
  await f.storage.startRequest({
    id: 'pending',
    sessionId: lease.id,
    sessionVersion: 0,
    question,
    createdAt,
    ...(submitted ? { submittedInput: submitted } : {}),
  });
  const live = createConversationTurnRetention({
    storage: f.storage,
    sessionId: lease.id,
    sessionVersion: 0,
    turnId: 'pending',
    createdAt,
  });
  await services().sendRagMessage(question, [], signal, {
    conversationScope: 'elsewhere-scope',
    suppressContextualOpening: true,
    onRetentionCandidate: live.save,
    ...(submitted ? { photoInput: photoInput(submitted) } : {}),
    retentionSession: lease,
    retentionRequestId: 'pending',
    retentionRequestCreatedAt: createdAt,
    onWorkflowPauseController: request => {
      pause = request;
    },
    openWorkflowContinuation: f.storage.openWorkflowContinuation,
    onWorkflowPaused: async () => false,
  });
  expect(asked).toBe(true);

  /** One refused photo tells which model is selected. It calls no model. */
  async function selectedModel() {
    let selected: Selected | undefined;
    const look = jest
      .spyOn(photoService, 'prepareConversationPhoto')
      .mockImplementation(async input => {
        selected = input.selected;
        throw new Error('Synthetic refusal.');
      });
    await services()
      .sendRagMessage('x', [], signal, {
        inputOrigin: 'composer',
        retentionSession: lease,
        photoInput: photoInput({
          ...photoOf({ provider: {} } as Selected),
        }),
      })
      .catch(() => {});
    look.mockRestore();
    return selected!;
  }

  return {
    ...f,
    async resume() {
      const from = bodies.length;
      const retained = createConversationTurnRetention({
        storage: f.storage,
        sessionId: lease.id,
        sessionVersion: 0,
        turnId: 'pending',
        createdAt,
        restored: true,
      });
      const result = await services()
        .conversationSessionOptions()
        .coldResume!.resume(
          { requestId: 'pending', sessionId: lease.id, sessionVersion: 0 },
          signal,
          {
            conversationScope: 'elsewhere-scope',
            retentionRequestId: 'pending',
            retentionSession: lease,
            ...(photo ? { confirmPhotoResume: async () => true } : {}),
            onWorkflowPauseController: jest.fn(),
            onRetentionCandidate: retained.save,
          },
        )
        .catch((error: unknown) => ({ error }));
      return { sent: bodies.slice(from), result };
    },
    end() {
      native?.restore();
      restore();
      jest.restoreAllMocks();
      f.close();
    },
  };
}

const cases = selectableModels.flatMap(model =>
  (['a question', 'a question with a photo'] as const).map(
    what => [model, what] as const,
  ),
);
describe.each(cases)('%s: %s', (model, what) => {
  const photo = what === 'a question with a photo';

  test.each([
    'built on an answer of a hidden conversation',
    'cited record edited',
    'record of the cited period edited',
    'cited summary built on an answer of a hidden conversation',
    'cited research built on an answer of a hidden conversation',
  ] as const)('Continue after a restart: %s', async reason => {
    for (const close of [false, true]) {
      const f = await pausedAfterLookup(model, reason, photo);
      try {
        if (close) await f.closeNow();
        const { sent, result } = await f.resume();
        expect(turnsIn(sent.join(), places)).toEqual(close ? [] : ['own']);
        if (!close) expect(result).toMatchObject({ status: 'completed' });
      } finally {
        f.end();
      }
    }
  });
});
