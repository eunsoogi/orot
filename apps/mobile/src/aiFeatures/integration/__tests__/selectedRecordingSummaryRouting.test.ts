import { createConversationSummaryIntegration } from '../conversationSummaryIntegration';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import type { RagConversationObserver } from '../../../ragConversation/conversationObserver';

const memoryQuestion = '기억해 줘: 합성 프로젝트 데모는 금요일이에요.';
const session = {
  inputOrigin: 'composer',
  retentionSession: { id: 'synthetic-session', version: 0 },
  retentionRequestId: 'synthetic-request',
} as const;
const selected = {
  sourceId: 'synthetic-recording',
  signal: new AbortController().signal,
  isCurrent: () => true,
};
const typedTarget = {
  intent: 'possibilities',
  entryKey: 'synthetic-target',
} as const;

function fixture() {
  const downstream = jest.fn(async () => ({ status: 'no_evidence' as const }));
  const { sendRagMessage } = createConversationSummaryIntegration({
    consent: { authorize: jest.fn() },
    dependencies: {},
    loadData: jest.fn(async () => ({}) as never),
    selectedAi: jest.fn(),
    registry: new LocalEvidenceReferenceRegistry(),
    sendRagMessage: downstream,
    loadSavedVisitQuestions: jest.fn(),
  });
  return { sendRagMessage, downstream };
}

it('attached questions reach only the closed recording route even with a leftover typed target', async () => {
  const f = fixture();
  const observer: RagConversationObserver = {
    ...session,
    selectedRecordingTranscript: selected,
  };
  expect(
    await f.sendRagMessage(
      'What is in this recording?',
      [],
      undefined,
      observer,
      typedTarget,
    ),
  ).toEqual({ status: 'no_evidence' });
  expect(f.downstream).toHaveBeenCalledWith(
    'What is in this recording?',
    [],
    undefined,
    observer,
    typedTarget,
  );
});

it('refuses a memory command with an attachment and sends a typed one to the selected model', async () => {
  const f = fixture();
  const controller = new AbortController();
  const active: RagConversationObserver = {
    ...session,
    selectedRecordingTranscript: selected,
  };
  expect(
    await f.sendRagMessage(memoryQuestion, [], controller.signal, active),
  ).toEqual({ status: 'failure', kind: 'validation_failed' });
  expect(f.downstream).not.toHaveBeenCalled();
  expect(
    await f.sendRagMessage(memoryQuestion, [], controller.signal, session),
  ).toEqual({ status: 'no_evidence' });
  expect(f.downstream).toHaveBeenCalledWith(
    memoryQuestion,
    [],
    controller.signal,
    // The stated fact is saved, and nothing on screen is offered with it.
    {
      ...session,
      reportBookmark: undefined,
      possibilityBookmark: undefined,
      archivedAnswerMemoryTarget: null,
      memoryCommand: true,
      suppressContextualOpening: true,
    },
  );
});
