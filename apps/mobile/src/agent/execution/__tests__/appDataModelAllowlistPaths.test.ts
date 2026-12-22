import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { LanguageModelProvider } from '@orot/model-runtime';
import { APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { classifyHealthSummaryMemory } from '../../../aiFeatures/integration/classifyHealthSummaryMemory';
import { conversationVisitQuestionsBookmarkAction } from '../../../aiFeatures/integration/conversationVisitQuestionsBookmarkAction';
import { bindDailyReportLocalDocumentTool } from '../../../aiFeatures/integration/dailyReportLocalDocumentTool';
import type { requireSelectedAi } from '../../../aiFeatures/integration/provider';
import { rememberHealthSummarySection } from '../../../aiFeatures/integration/rememberHealthSummarySection';
import { appleFoundationModelsProvider } from '../../../providers/apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../../providers/selection/options';
import { testOnDeviceProvider } from '../../../providers/testSupport/testOnDeviceProvider';

/**
 * Each on-device app-data path refuses a provider that only declares on-device
 * processing: no model dispatch, no confirmation, no storage access. The Apple
 * controls change only the provider and show the refusal comes from the allowlist.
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

  it('the local Daily document opens no native owner', () => {
    const open = jest.fn();
    const bound = bindDailyReportLocalDocumentTool({
      selected: onDeviceSelection(testOnDeviceProvider()),
      runId: 'synthetic-run',
      snapshot: {} as never,
      factSourceIndexes: [[0]],
      day: {} as never,
      data: { findIdentifiers: jest.fn() } as never,
      current: () => true,
      reprove: jest.fn(),
      open,
    });
    expect(bound).toBeUndefined();
    expect(open).not.toHaveBeenCalled();
  });
});
