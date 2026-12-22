import '../testSupport/hideConversationSavedRecaps';
import { templateDispatchEndpoints } from '../testSupport/templateDispatchEndpoints';
import { act, render, screen } from '@testing-library/react-native';
import { ConversationScreen } from '../ConversationScreen';
import {
  ConversationSessionsProvider,
  useConversationSessions,
} from '../ConversationSessionsContext';
import type { ConversationScreenProps } from '../ConversationScreenProps';
import {
  activeSessionExecution,
  setup,
} from '../testSupport/continuousSessionFixture';
import {
  countVisitFixtureCompletions,
  renderMountedVisitTemplate,
  submitVisitFixturePrompt,
} from '../testSupport/mountedVisitTemplateFixture';
import { continuousSessionOption } from '../../aiFeatures/integration/continuousSessionOption';
import { syntheticTemplateTransport } from '../../aiFeatures/integration/testSupport/conversationTemplateTransportFixture';

jest.mock('../../aiFeatures/integration/conversationDailyReport');

test.each([
  ['visit-questions', '다음 진료 질문 만들어줘'],
  ['daily-report', '오늘 건강 기록을 일일 보고서로 만들어줘'],
  // A stale model choice of the removed Health Record Summary is ordinary.
  ['health-summary', '전체 건강 정보를 중요한 부분만 요약해줘'],
  ['possibilities', '내 건강 기록에서 질환 가능성을 정리해줘'],
  ['ordinary', '다음 진료 일정이 언제야?'],
] as const)(
  'owned on-device composer routes the completed proposal into the matching app action (%s)',
  async (intent, prompt) => {
    const f = await setup();
    const plan = syntheticTemplateTransport('apple', intent, () => {});
    const { provider } = plan;
    const modelId = 'selected-model';
    const selection = { providerId: provider.id, modelId };
    const selected = {
      status: 'ready' as const,
      selection,
      provider,
      modelId,
      option: {
        provider,
        modelId,
        displayName: 'Synthetic Plan',
        privacyBoundary: 'on-device' as const,
        availability: { status: 'available' as const },
      },
      remoteProcessing: false,
      recipient: 'Synthetic selected Plan',
    };
    // Mock only the operating-system lease and selected Plan's transport. Use
    // SQLite's actual current request proof rather than injecting an observer.
    const execution = activeSessionExecution();
    const options = {
      ...f.options,
      ...continuousSessionOption(
        async () => selected,
        async () => f.storage,
        () => id => (id === provider.id ? () => true : null),
      ),
      execution,
    };
    const answer = '합성 작업 완료';
    const finish: ConversationScreenProps['onSend'] = async (
      question,
      _history,
      signal,
      observer,
    ) => {
      const { rows } = await f.database.execute(
        "SELECT id FROM conversation_requests WHERE status = 'active'",
      );
      expect(rows).toEqual([{ id: observer?.retentionRequestId }]);
      await observer?.onRetentionCandidate?.(
        {
          question,
          answer,
          providerId: provider.id,
          modelId,
          sources: [],
          citations: [],
        },
        signal!,
      );
      return { status: 'answer', answer, citations: [] };
    };
    const {
      visit,
      rag,
      daily,
      authorize,
      integration,
      loadSelection,
      loadAccount,
    } = templateDispatchEndpoints(selected, answer, finish);
    let sessions: ReturnType<typeof useConversationSessions> | undefined;
    function Composer() {
      sessions = useConversationSessions();
      return (
        <ConversationScreen
          onSend={integration.sendRagMessage}
          prepareVisitQuestions={visit}
          renderVisitQuestions={renderMountedVisitTemplate}
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
        />
      );
    }
    const view = await render(
      <ConversationSessionsProvider options={options}>
        <Composer />
      </ConversationSessionsProvider>,
    );
    try {
      await act(async () => {
        await sessions?.synchronizeModel();
      });
      await submitVisitFixturePrompt(prompt);
      if (intent === 'visit-questions') {
        await screen.findByTestId('inline-visit-regenerate');
        expect(visit.mock.calls[0]?.[4]).toMatchObject({
          intent: 'visit-questions',
        });
      } else {
        await screen.findByText(answer, undefined, { timeout: 6_000 });
        expect(screen.queryByTestId('inline-visit-regenerate')).toBeNull();
      }
      expect(
        [visit, daily, rag].map(handler => handler.mock.calls.length),
      ).toEqual([
        Number(intent === 'visit-questions'),
        Number(intent === 'daily-report'),
        Number(
          intent === 'ordinary' ||
            intent === 'health-summary' ||
            intent === 'possibilities',
        ),
      ]);
      if (intent === 'possibilities')
        expect(rag.mock.calls[0]?.[4]).toMatchObject({
          intent,
          typedPossibilityReport: true,
        });
      if (intent === 'ordinary' || intent === 'health-summary')
        expect(rag.mock.calls[0]?.[4]).toBeUndefined();
      expect(loadAccount).not.toHaveBeenCalled();
      expect(plan.calls()).toBe(1);
      plan.assertRequest(prompt);
      expect(authorize).not.toHaveBeenCalled();
      expect(await countVisitFixtureCompletions(f.database)).toBe(1);
    } finally {
      await view.unmount();
      loadSelection.mockRestore();
      loadAccount.mockRestore();
      f.store.dispose();
      f.close();
    }
  },
);
