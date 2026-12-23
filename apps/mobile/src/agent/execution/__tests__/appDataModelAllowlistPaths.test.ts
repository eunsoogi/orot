import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { classifyHealthSummaryMemory } from '../../../aiFeatures/integration/classifyHealthSummaryMemory';
import { conversationVisitQuestionsBookmarkAction } from '../../../aiFeatures/integration/conversationVisitQuestionsBookmarkAction';
import { createDailyReportService } from '../../../aiFeatures/integration/dailyReportService';
import {
  reportObservation,
  reportRequest,
} from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import type { requireSelectedAi } from '../../../aiFeatures/integration/provider';
import { rememberHealthSummarySection } from '../../../aiFeatures/integration/rememberHealthSummarySection';
import { appDataReads } from '../../../conversationTools/appDataReads';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { testOnDeviceProvider } from '../../../providers/testSupport/testOnDeviceProvider';

/**
 * App-data privileges cannot be acquired by declaring on-device processing.
 * Each path refuses its privileged operation; the ordinary Daily writer can
 * still produce a report without opening the supplemental document owner.
 */
type Selected = ReturnType<typeof requireSelectedAi>;

function onDeviceSelection(provider: LanguageModelProvider): Selected {
  return {
    status: 'ready',
    provider,
    modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    recipient: 'synthetic on-device recipient',
    remoteProcessing: false,
    selection: {
      providerId: provider.id,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
    },
    option: {
      provider,
      modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
      displayName: 'synthetic',
      privacyBoundary: 'on-device',
      availability: { status: 'available' },
    },
    onDeviceSelectionWitness: {
      isCurrent: () => true,
      subscribe: () => () => {},
    },
  };
}

const consent = {
  authorize: jest.fn(async () => 'authorized'),
} as unknown as ExecutionConsentPort;

describe('on-device app-data paths with a declared but unlisted provider', () => {
  it('Health Summary memory classification neither confirms nor dispatches', async () => {
    const provider = testOnDeviceProvider();
    const generate = jest.spyOn(provider, 'generate');
    const confirm = jest.fn(async () => false);
    const run = (selected: Selected) =>
      classifyHealthSummaryMemory({
        question: 'Keep the sleep part of that summary.',
        selected,
        current: () => true,
        confirm,
        signal: new AbortController().signal,
        consent,
      });
    await expect(run(onDeviceSelection(provider))).resolves.toBeUndefined();
    expect(confirm).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    await run(onDeviceSelection(appleFoundationModelsProvider));
    expect(confirm).toHaveBeenCalledTimes(1);
  });

  it('remembering a Health Summary section reads and selects nothing', async () => {
    const loadData = jest.fn();
    const select = jest.fn();
    const run = (providerId: string) =>
      rememberHealthSummarySection({
        observer: {
          inputOrigin: 'composer',
          retentionRequestId: 'synthetic-request',
          retentionSession: { id: 'lease', version: 1 },
          reportBookmark: {
            lease: { id: 'lease', version: 1 },
            section: {
              current: () => false,
              signal: new AbortController().signal,
            },
          },
          expectedConversationModel: {
            providerId,
            modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
          },
        } as never,
        question: 'Remember the sleep part.',
        protectedRequest: false,
        signal: new AbortController().signal,
        loadData,
        select,
        consent,
      });
    await expect(run(testOnDeviceProvider().id)).resolves.toBeUndefined();
    await expect(run(APPLE_PROVIDER_ID)).resolves.toBe('ordinary');
    expect(loadData).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  // The app stores and proves the original, so its bookmark needs no listed
  // provider. The selected model must still be its current owner.
  it('the Visit Questions bookmark follows the current owner, not the list', () => {
    const offer = (providerId: string, current = true) =>
      conversationVisitQuestionsBookmarkAction(
        {
          inputOrigin: 'composer',
          retentionSession: { id: 'lease', version: 1 },
          visitQuestionsBookmark: {
            lease: { id: 'lease', version: 1 },
            current: () => true,
          },
          templateProposalOwner: { providerId, current: () => current },
        } as never,
        'synthetic-run',
        {
          scope: 'visit-questions-link',
          isCurrent: () => true,
        } as never,
      ).actions;
    for (const id of [testOnDeviceProvider().id, APPLE_PROVIDER_ID]) {
      expect(offer(id)).toHaveLength(1);
      expect(offer(id, false)).toEqual([]);
    }
  });

  it.each([false, true])(
    'the shared Daily path requests a document owner only for Apple (%s)',
    async allow => {
      await withMigratedDatabase(async ({ database }) => {
        await createRecordRepository(database).put(
          'health_observation',
          reportObservation,
        );
        const provider: LanguageModelProvider = allow
          ? appleFoundationModelsProvider
          : testOnDeviceProvider();
        const generate = jest.spyOn(provider, 'generate').mockResolvedValue({
          ok: true,
          value: {
            text: '{"type":"result","value":{"indexes":[0]}}',
            toolCalls: [],
            finishReason: 'complete',
          },
        });
        // The Apple report arrives as a watched stream of the same reply.
        const stream = allow
          ? jest
              .spyOn(appleFoundationModelsProvider, 'stream')
              .mockImplementation(async function* (sent, options) {
                const reply = await provider.generate(sent, options);
                yield reply.ok
                  ? {
                      ok: true,
                      value: { type: 'completed', response: reply.value },
                    }
                  : reply;
              })
          : undefined;
        const open = jest.fn(() => undefined);
        const authorize = jest.fn(async () => 'renewal_required' as const);
        try {
          const result = await createDailyReportService({
            database,
            now: () => '2035-01-01T12:00:00Z',
            createRunId: () => 'daily-allowlist',
            resolveSelected: async () => onDeviceSelection(provider),
            consent: { authorize },
            openNativeDailyDocumentOwner: open,
          })(reportRequest());
          expect(result.status).toBe('completed');
          expect(open).toHaveBeenCalledTimes(allow ? 1 : 0);
          if (allow)
            expect(open).toHaveBeenCalledWith(
              expect.objectContaining({
                runId: 'daily-allowlist',
                selected: expect.objectContaining({ provider }),
              }),
            );
          expect(generate).toHaveBeenCalledTimes(1);
          // Both get the ordinary reads every tool-calling model gets, limited
          // to the snapshot already prepared. Neither has a document read here.
          expect(
            generate.mock.calls[0]?.[0].tools?.map(({ name }) => name),
          ).toEqual([appDataReads.health, appDataReads.personal]);
          expect(authorize).not.toHaveBeenCalled();
        } finally {
          generate.mockRestore();
          stream?.mockRestore();
        }
      });
    },
  );
});
