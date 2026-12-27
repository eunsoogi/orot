import '../../../test-support/mocks/unlockedDevice';
import { fireEvent, render } from '@testing-library/react-native';
import type { AiFeatureLocalData } from '../../aiFeatures/integration/localData';
import { createArchivedCitationService } from '../../aiFeatures/integration/archivedCitationService';
import { createConversationRetentionBridge } from '../../aiFeatures/integration/conversationRetentionBridge';
import { conversationSavedHistoryDisplayOption } from '../../aiFeatures/integration/conversationSavedHistoryDisplayOption';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { ConversationMessage } from '../ConversationMessage';
import { ConversationTranscriptMessages } from '../ConversationTranscriptMessages';
import { createConversationSessionRetention } from '../conversationSessionRetention';
import { createConversationSessions } from '../conversationSessions';
import { savedHistoryTranscript } from '../conversationSavedHistoryDisplay';
import { ResolveArchivedCitationContext } from '../useArchivedCitationOpen';
import { runRagConversationTurn } from '../service';
import { fixture, response } from '../testSupport/conversationEnvelopeFixtures';

test('reopens a completed cited conversation without another provider request', async () => {
  const f = await healthContextFixture();
  const storage = createConversationArtifactStorage(f.database);
  let sequence = 0;
  const sessions = createConversationSessions({
    retention: createConversationSessionRetention({
      openStorage: async () => storage,
      createId: () => `cited-turn-${++sequence}`,
      now: () => '2026-10-05T00:00:00.000Z',
    }),
  });
  const model = fixture();
  const answer = '합성 기록의 심박수를 확인했어요.';
  const displayedAnswer = `${answer}\n\n원문 기록 당시의 내용을 바탕으로 한 답변이에요.`;
  model.generate.mockReset().mockResolvedValueOnce(
    response({
      type: 'result',
      value: { answerKind: 'grounded', answer },
      citations: [f.item.evidenceId],
    }),
  );
  const chunk = f.registry.toSearchChunk(f.item, 'synthetic heart rate', {
    status: 'unreviewed',
  });
  const onOpenSource = jest.fn();
  const onLinkError = jest.fn();
  let observed: unknown;
  try {
    sessions.setDraft(1, '기록의 심박수를 알려 주세요.');
    await sessions.send(
      1,
      async (question, previousMessages, signal, observer) => {
        const bridge = createConversationRetentionBridge({
          observer,
          registry: f.registry,
          question,
          providerId: 'sample',
          modelId: 'sample',
          signal: signal!,
        });
        const result = await runRagConversationTurn(
          {
            ...model.options,
            question,
            previousMessages,
            loadCurrentEvidence: async () => ({
              batch: {
                items: [f.item],
                coverage: [
                  {
                    sourceKind: 'personal_record',
                    searchedSourceIds: [f.item.sourceId],
                    returnedCount: 1,
                    resultLimit: 1,
                    gaps: [],
                    truncated: false,
                  },
                ],
                conflicts: [],
              },
              chunks: [chunk],
            }),
            rag: {
              search: jest.fn(async () => [{ chunk, score: 1 }] as never),
            },
            resolveLocalEvidenceIdentity: reference =>
              f.registry.resolve(reference),
            onValidatedEvidence: bridge.onValidatedEvidence,
            workflow: {
              ...model.options.workflow,
              revalidateEvidence: (refs, abortSignal) =>
                f.registry.revalidateEvidence(refs, abortSignal),
              execution: {
                ...model.options.workflow.execution,
                allowedScope: { sourceKinds: ['personal_record'] },
              },
            },
          },
          { signal },
        );
        const saved = await bridge.finish(result);
        observed = saved;
        return saved.outcome;
      },
    );
    expect(model.generate).toHaveBeenCalledTimes(1);
    expect(observed).toMatchObject({
      retained: true,
      outcome: { status: 'answer' },
    });
    const liveMessage = sessions.getSnapshot().sessions[0]!.messages.at(-1)!;
    expect(liveMessage.content).toBe(displayedAnswer);
    expect(liveMessage.citations).toHaveLength(1);
    const originalSource = f.registry.resolve(liveMessage.citations![0]!);
    expect(originalSource).toBeDefined();
    const live = await render(
      <ConversationTranscriptMessages
        messages={sessions.getSnapshot().sessions[0]!.messages}
        instructions={undefined}
        replyFocus={undefined}
        onLayout={jest.fn()}
        messageProps={{ onOpenSource, onLinkError }}
      />,
    );
    expect(live.getByText(displayedAnswer)).toBeTruthy();
    expect(live.getByLabelText(/원문 근거 열기/u)).toBeTruthy();
    await live.unmount();
    const read = conversationSavedHistoryDisplayOption(async () => storage);
    const page = await read('cited-turn-1', 0, new AbortController().signal);
    const restored = savedHistoryTranscript(
      [{ row: page.rows[0]!, questionId: -1, answerId: -2 }],
      [],
    )[1]!;
    expect(restored.content).toBe(displayedAnswer);
    const archive = createArchivedCitationService(
      async () =>
        ({
          openConversationArtifactStorage: async () => storage,
        }) as AiFeatureLocalData,
    );
    const reopened = await render(
      <ResolveArchivedCitationContext.Provider value={archive.resolve}>
        <ConversationMessage
          message={restored}
          onOpenSource={onOpenSource}
          onLinkError={onLinkError}
        />
      </ResolveArchivedCitationContext.Provider>,
    );
    try {
      expect(reopened.getByText(displayedAnswer)).toBeTruthy();
      await fireEvent.press(
        reopened.getByRole('button', { name: '건강 기록' }),
      );
      expect(onOpenSource).toHaveBeenCalledWith(
        originalSource,
        expect.anything(),
      );
      expect(onLinkError).not.toHaveBeenCalled();
      expect(model.generate).toHaveBeenCalledTimes(1);
    } finally {
      await reopened.unmount();
    }
  } finally {
    sessions.dispose();
    f.close();
  }
});
