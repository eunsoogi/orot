import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { APPLE_FOUNDATION_MODEL_SELECTION_ID } from '../../providers/selection/options';
import { APPLE_PCC_MODEL_ID } from '../../providers/selection/privateCloudCompute';
import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';
import type { Outcome, Stage } from '../../providers/diagnosticTypes';
import type { RagConversationObserver } from '../../ragConversation/conversationObserver';
import { reportOpening } from './openingObservation';
import type { requireSelectedAi } from './provider';

/** Attribute only a launched diagnostic process's explicit, current Apple summary choice. */
export function createHealthSummaryDiagnostic(
  observer?: RagConversationObserver,
) {
  let selected = false;
  const scope = () => {
    try {
      return (
        observer?.explicitHealthSummaryDiagnosticShortcut?.() === true &&
        observer.inputOrigin === 'shortcut' &&
        !observer.photoInput &&
        !observer.selectedRecordingTranscript &&
        readProviderDiagnosticsBridge()?.enabled === true &&
        observer.expectedConversationModel?.isCurrent?.() !== false
      );
    } catch {
      return false;
    }
  };
  return {
    admit(
      value: ReturnType<typeof requireSelectedAi>,
    ): 'health_summary' | 'disease' {
      const { provider, modelId, option, selection, remoteProcessing } = value;
      const expected = observer?.expectedConversationModel;
      selected =
        scope() &&
        provider.id === selection.providerId &&
        modelId === selection.modelId &&
        provider.id === option.provider.id &&
        modelId === option.modelId &&
        (!expected ||
          (expected.providerId === provider.id &&
            expected.modelId === modelId)) &&
        ((provider.id === APPLE_PROVIDER_ID &&
          modelId === APPLE_FOUNDATION_MODEL_SELECTION_ID &&
          option.privacyBoundary === 'on-device' &&
          !remoteProcessing) ||
          (provider.id === APPLE_PCC_PROVIDER_ID &&
            modelId === APPLE_PCC_MODEL_ID &&
            option.privacyBoundary === 'selected-context-remote' &&
            remoteProcessing));
      return selected ? 'health_summary' : 'disease';
    },
    feature: () =>
      selected && scope() ? ('health_summary' as const) : ('disease' as const),
    report(stage: Stage, outcome: Outcome) {
      if (selected && scope()) reportOpening(stage, outcome, 'health_summary');
    },
  };
}
export type HealthSummaryDiagnostic = ReturnType<
  typeof createHealthSummaryDiagnostic
>;
