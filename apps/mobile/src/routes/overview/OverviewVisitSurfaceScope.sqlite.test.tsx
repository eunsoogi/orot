import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { View as MockView } from 'react-native';
import { act } from '@testing-library/react-native';
import { t } from '../../i18n';
import { VISIT_FAILURE_COPY } from './testSupport/overviewVisitFailureCases';
import { installOverviewVisitReplyLifecycle } from './testSupport/overviewVisitReplyLifecycle';
import { openOverviewVisitSurfaceScene } from './testSupport/overviewVisitSurfaceScene';

const mockSearch: { mode?: 'ok' | 'cancelled' | 'throw' } = {};

jest.mock('../../assistantAppearance/FloatingAssistantSurface', () => ({
  FloatingAssistantSurface: ({ children, reply }: any) => (
    <MockView>
      {children}
      {reply}
    </MockView>
  ),
}));
jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({ ready: true }),
}));
jest.mock('../../aiFeatures/integration/visitQuestionPublicSearch', () => ({
  ...jest.requireActual(
    '../../aiFeatures/integration/visitQuestionPublicSearch',
  ),
  visitQuestionPublicSearch: async () => {
    if (mockSearch.mode === 'throw') throw new Error('synthetic search error');
    if (mockSearch.mode === 'cancelled')
      return { result: { status: 'cancelled' } };
    return {
      result: { status: 'unavailable' },
      caveat: 'public_search_failed',
      spentModelCall: false,
    };
  },
}));
jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));

installOverviewVisitReplyLifecycle();
jest.setTimeout(60000);

beforeEach(() => {
  mockSearch.mode = 'ok';
});

describe('At a Glance visit surface failure scope and public search resilience', () => {
  test.each([false, true])(
    'clears prior visit failure before a subsequent ordinary answer (dismissed=%s)',
    async dismissFirst => {
      const s = await openOverviewVisitSurfaceScene({ code: 'safety_refusal' });
      try {
        expect((await s.press()).bubbleError).toBe(true);
        if (dismissFirst) {
          await act(async () =>
            s.store.dismissError(s.store.getSnapshot().activeId),
          );
          await s.flush(10);
        }
        delete s.fault.code;
        await act(async () => {
          await s.store.sendPrompt(
            s.store.getSnapshot().activeId,
            '오늘 수면 패턴을 요약해줘',
            async (question, _history, signal, observer) => {
              await observer?.onRetentionCandidate?.(
                {
                  question,
                  answer: '합성 일반 답변입니다.',
                  providerId: 'apple-foundation-models',
                  modelId: 'synthetic-visit-model',
                  sources: [],
                  citations: [],
                },
                signal!,
              );
              return {
                status: 'answer',
                answer: '합성 일반 답변입니다.',
                citations: [],
              };
            },
          );
        });
        await s.flush(20);
        const after = s.inspect();
        expect({
          bubbleError: after.bubbleError,
          bubbleText: after.bubbleText,
          cardAlerts: after.cardAlerts,
        }).toEqual({
          bubbleError: false,
          bubbleText: '합성 일반 답변입니다.',
          cardAlerts: [],
        });
      } finally {
        await s.close();
      }
    },
  );

  test('clears failure on same-id edit or visit switch and retains it on remount', async () => {
    const s = await openOverviewVisitSurfaceScene({ code: 'safety_refusal' });
    try {
      const orig = s.f.prepared.appointment;
      expect((await s.press()).cardAlerts.length).toBeGreaterThan(0);
      await s.setProps({ mounted: false });
      await s.setProps({ mounted: true });
      expect(s.inspect().cardAlerts.length).toBeGreaterThan(0);
      expect(s.inspect().bubbleError).toBe(true);
      await s.setProps({ appointment: { ...orig, reason: '수정된 사유' } });
      expect(s.inspect().cardAlerts).toEqual([]);
      expect(s.inspect().bubbleText).toBe('');
      await s.setProps({ appointment: orig });
      expect((await s.press()).cardAlerts.length).toBeGreaterThan(0);
      await s.setProps({
        appointment: {
          ...orig,
          id: 'other-visit',
          calendarEventIdentifier: 'other-cal',
        },
      });
      expect(s.inspect().cardAlerts).toEqual([]);
      expect(s.inspect().bubbleText).toBe('');
    } finally {
      await s.close();
    }
  });

  test('shows matching interruption copy on non-user public search cancellation and retries cleanly', async () => {
    mockSearch.mode = 'cancelled';
    const s = await openOverviewVisitSurfaceScene();
    try {
      const first = await s.press();
      expect(first.cardAlerts).toEqual([VISIT_FAILURE_COPY.interruptedOther]);
      expect(first.bubbleError).toBe(true);
      expect(first.bubbleText).toBe(VISIT_FAILURE_COPY.interruptedOther);
      expect(first.bubbleText).not.toBe(t('ragConversation.failureCancelled'));
      mockSearch.mode = 'ok';
      const second = await s.press();
      expect(second.hasDraft).toBe(true);
      expect(second.cardAlerts).toEqual([]);
    } finally {
      await s.close();
    }
  });

  test('continues generation when public search throws unexpectedly', async () => {
    mockSearch.mode = 'throw';
    const s = await openOverviewVisitSurfaceScene();
    try {
      const res = await s.press();
      expect(res.hasDraft).toBe(true);
      expect(res.cardAlerts).toEqual([]);
      expect(res.bubbleError).toBe(false);
    } finally {
      await s.close();
    }
  });
});
