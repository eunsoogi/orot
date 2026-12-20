import { act, renderHook, waitFor } from '@testing-library/react-native';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { generateConversationVisitQuestions } from '../conversationVisitQuestions';
import { useNextVisitQuestionsRoute } from '../useNextVisitQuestionsRoute';
import type { NextVisitQuestionsRouteProps } from '../NextVisitQuestionsRoute.types';
import type { ResolveConversationModelDisplay } from '../provider';

test.each([
  ['authentication_required', 'provider_authentication'],
  ['rate_limited', 'provider_rate_limited'],
  ['malformed_response', 'provider_response_malformed'],
  ['provider_unavailable', 'provider_unavailable'],
] as const)(
  'Visit preserves selected provider preflight failure %s',
  async (code, kind) => {
    const operations = {
      loadAppointment: jest.fn(async () => appointment),
      generate: jest.fn(),
      save: jest.fn(),
    };
    const selected = jest.fn<
      ReturnType<ResolveConversationModelDisplay>,
      Parameters<ResolveConversationModelDisplay>
    >(async () => ({ status: 'unavailable', providerErrorCode: code }));
    const confirm = jest.fn(async () => false);
    const saved = jest.fn(async (appointmentId: string) => ({
      status: 'ready' as const,
      appointmentId,
      questions: [],
      caveats: [],
      restorationNotice: '',
    }));
    const props: NextVisitQuestionsRouteProps = {
      operations,
      confirmConsent: confirm,
      resolveSelectedAi: selected,
      onBack: jest.fn(),
      onOpenProviderSelection: jest.fn(),
      onOpenSource: jest.fn(),
      onRouteStateChange: jest.fn(),
      resolveSource: jest.fn(),
      registerVisitQuestionSource: jest.fn(),
      loadSavedVisitQuestions: saved,
      selectedAiRevision: 0,
    };
    const awaitOwned = new AbortController().signal;
    const dedicated = await renderHook(() => useNextVisitQuestionsRoute(props));
    try {
      const message = getRagConversationFailureCopy(kind);
      await waitFor(() =>
        expect(dedicated.result.current.provider).toMatchObject({
          status: 'error',
          message,
        }),
      );
      await act(async () => {
        await expect(
          dedicated.result.current.onGenerate(
            appointment,
            { providerId: 'anthropic-api', modelId: 'synthetic' },
            awaitOwned,
          ),
        ).resolves.toMatchObject({ status: 'provider_unavailable', message });
      });
      await expect(
        generateConversationVisitQuestions({
          ownerKey: 'visit-owned-error',
          appointmentId: appointment.id,
          request: '합성 진료 질문 요청',
          operations,
          loadSaved: saved,
          resolveSelectedAi: selected,
          confirmConsent: confirm,
          isCurrentOwner: () => true,
          signal: awaitOwned,
        }),
      ).resolves.toEqual({
        status: 'provider_unavailable',
        providerErrorCode: code,
      });
      expect(selected.mock.calls.some(call => call[1]?.kind === 'report')).toBe(
        true,
      );
      expect(operations.generate).not.toHaveBeenCalled();
      expect(confirm).not.toHaveBeenCalled();
    } finally {
      await dedicated.unmount();
    }
  },
);
