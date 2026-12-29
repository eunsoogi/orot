import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import { NavigationModal } from '../../navigation/NavigationModal';
import {
  fullWindowOrientations,
  MeasuredModalGeometry,
} from '../../layout/MeasuredModalRail';
import { useRailPreservingFullscreenPresentation } from '../../layout/useRailPreservingModal';
import InferenceDisclosureModalPanel from './InferenceDisclosureModalPanel';
import { summaryContent } from './disclosureContent';
import { useDisclosureItems } from './useDisclosureItems';

interface InferenceDisclosureSheetProps {
  readonly summary: SettingsDisclosureSummary;
  readonly onDecision: (approved: boolean) => void;
  /** Optional dismiss handler when closing without choosing an action is distinct from declining. */
  readonly onDismiss?: () => void;
  /** The caller stores the overseas choice after the consents of this sheet. */
  readonly callerStoresOverseas?: boolean;
}

/** The one consent sheet of the model settings; nothing is sent from here. */
export default function InferenceDisclosureSheet({
  summary,
  onDecision,
  onDismiss,
  callerStoresOverseas,
}: InferenceDisclosureSheetProps) {
  const presentation = useRailPreservingFullscreenPresentation(true);
  const choice = useDisclosureItems(summary, callerStoresOverseas);
  const close = () => (onDismiss ? onDismiss() : onDecision(false));

  return (
    <NavigationModal
      testID="inference-disclosure-modal"
      // The full window keeps the Duo rail, whose close button and the VoiceOver escape
      // gesture are the same denied decision as Cancel, never an implicit approval.
      presentationStyle={presentation.style}
      supportedOrientations={fullWindowOrientations}
      onRequestClose={close}
      visible
    >
      <MeasuredModalGeometry>
        <InferenceDisclosureModalPanel
          content={summaryContent(summary)}
          choice={choice}
          onApprove={() => choice.approve(() => onDecision(true))}
          onCancel={() => onDecision(false)}
          onClose={close}
          cancelLabel={summary.cancelLabel}
          presentation={presentation}
        />
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}
