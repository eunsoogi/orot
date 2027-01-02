import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { screen } from '@testing-library/react-native';
import { APPLE_PCC_PROVIDER_ID } from '../../providers/selection/privateCloudCompute';
import { OPENAI_RESPONSES_PROVIDER_ID } from '../../providers/openAiResponses/openAiResponsesIdentity';
import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { overviewVisitFailureCopyForKind } from './overviewVisitFailureCopy';
import {
  VISIT_FAILURE_COPY,
  visitFailureCases,
} from './testSupport/overviewVisitFailureCases';
import { installOverviewVisitReplyLifecycle } from './testSupport/overviewVisitReplyLifecycle';
import {
  prepareVisitConsentCredential,
  rotateVisitApiKey,
} from './testSupport/overviewVisitTakeoverCredentials';
import {
  draftText,
  genericErrorText,
  openOverviewVisitScene,
} from './testSupport/overviewVisitTakeoverHarness';
import { questions, read } from './testSupport/visitReplyScripts';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic' },
  STORAGE_TYPE: { RSA: 'KeystoreRSAECB' },
  getGenericPassword: jest.fn(async () => false),
  setGenericPassword: jest.fn(async () => ({ service: 'synthetic' })),
  resetGenericPassword: jest.fn(async () => true),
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

describe('At a Glance visit failure parity across models', () => {
  test.each(['on-device', 'anthropic-api', 'account'] as const)(
    'aligns card and bubble failure copy for %s and recovers on second press',
    async model => {
      for (const [label, makeFault, expected] of visitFailureCases) {
        const scene = await openOverviewVisitScene({
          model,
          saved: label === 'provider refusal',
        });
        try {
          Object.assign(scene.fault, makeFault(scene));
          const first = await scene.press();
          expect(`${model}/${label}: ${first.cardStatus}`).toContain(expected);
          expect(first.cardStatus).not.toContain(genericErrorText);
          expect(first.bubble?.type).toBe('error');
          expect(first.bubble?.text).toBe(expected);
          if (label === 'provider refusal') expect(first.hasSaved).toBe(true);
          else
            expect(screen.getByText(expected).props.accessibilityRole).toBe(
              'alert',
            );
          const callsBeforeLeave = first.totalCalls;
          await scene.setCard({ active: false });
          await scene.setCard({ active: true });
          expect(scene.store.getSnapshot().sessions.length).toBeGreaterThan(0);
          scene.resetFault();
          const second = await scene.press([read, questions()]);
          expect(second.hasDraft).toBe(true);
          expect(second.all.some(line => line.includes(draftText))).toBe(true);
          expect(second.cardStatus).toBe('');
          expect(second.totalCalls).toBeGreaterThanOrEqual(callsBeforeLeave);
        } finally {
          await scene.close();
        }
      }
    },
  );

  test.each(['on-device', 'anthropic-api', 'account'] as const)(
    'explicit stop shows no failure copy for empty, saved, draft, and late error (%s)',
    async model => {
      for (const mode of ['empty', 'saved', 'draft', 'stop-late'] as const) {
        const scene = await openOverviewVisitScene({
          model,
          saved: mode === 'saved' || mode === 'stop-late',
        });
        try {
          if (mode === 'draft') {
            expect((await scene.press([read, questions()])).hasDraft).toBe(
              true,
            );
          }
          let stoppedOnce = false;
          scene.fault.onModel = () => {
            if (stoppedOnce) return;
            stoppedOnce = true;
            scene.store.cancel(scene.store.getSnapshot().activeId);
          };
          if (mode === 'stop-late') scene.fault.code = 'internal_error';
          const stopped = await scene.press();
          if (mode === 'saved' || mode === 'stop-late')
            expect(stopped.hasSaved).toBe(true);
          if (mode === 'draft') expect(stopped.hasDraft).toBe(true);
          expect(stopped.cardStatus).toBe('');
          expect(stopped.cardStatus).not.toContain(genericErrorText);
          expect(screen.queryByRole('alert')).toBeNull();
          expect(stopped.bubble).toBeUndefined();
        } finally {
          await scene.close();
        }
      }
    },
  );

  test('keeps Conversation failure and interruption copy untouched', () => {
    expect(getRagConversationFailureCopy('provider_refused')).toBe(
      t('ragConversation.failureProviderRefused'),
    );
    expect(
      getRagConversationFailureCopy('required_evidence_tool_missing'),
    ).toBe(t('ragConversation.failureRequiredEvidenceTool'));
    expect(getRagConversationFailureCopy('provider_output_length')).toBe(
      t('ragConversation.failureOutputLength'),
    );
    expect(t('conversationInterruption.protected-data')).toContain(
      '저장된 진행 상황을 확인',
    );
    expect(overviewVisitFailureCopyForKind('unavailable')).toBe(
      VISIT_FAILURE_COPY.unknown,
    );
  });

  test.each([
    ['on-device', undefined],
    ['private-cloud', APPLE_PCC_PROVIDER_ID],
    ['account', 'chatgpt-plan:synthetic-account:synthetic-visit-model'],
    ['anthropic-api', undefined],
    ['gemini-api', undefined],
    ['openai-api-responses', OPENAI_RESPONSES_PROVIDER_ID],
  ] as const)(
    'connects %s through real settings consent storage and key rotation checks',
    async (model, providerIdOverride) => {
      const remote = model !== 'on-device';
      let keyValid = true;
      const unconsented = await openOverviewVisitScene({
        model,
        initialFault: {
          providerIdOverride,
          useRealConsent: true,
          grantRealConsent: false,
        },
      });
      try {
        const blocked = await unconsented.press();
        expect(blocked.hasDraft).toBe(!remote);
        if (remote) expect(blocked.calls).toBe(0);
      } finally {
        await unconsented.close();
      }
      if (!remote) return;
      const consented = await openOverviewVisitScene({
        model,
        initialFault: {
          providerIdOverride,
          useRealConsent: true,
          grantRealConsent: true,
          keyCurrent: model.includes('api') ? () => keyValid : undefined,
        },
      });
      try {
        expect((await consented.press()).hasDraft).toBe(true);
        if (!model.includes('api')) return;
        keyValid = false;
        await rotateVisitApiKey(model, null);
        const removed = await consented.press();
        expect(removed.outcome?.status).toBe('failure');
        expect(removed.cardStatus).not.toBe('');
        expect(removed.hasDraft).toBe(true);
        keyValid = true;
        await rotateVisitApiKey(model, 'synthetic-key-rotated');
        await prepareVisitConsentCredential({
          model,
          selection: { providerId: model, modelId: 'synthetic-visit-model' },
          grantRealConsent: true,
        });
        expect((await consented.press()).hasDraft).toBe(true);
      } finally {
        await consented.close();
      }
    },
  );
});
