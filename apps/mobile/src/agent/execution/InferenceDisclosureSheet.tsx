import type { SettingsDisclosureSummary } from './settingsDisclosureSummary';
import { AppButton } from '../../layout/AppButton';
import { t } from '../../i18n';
import { NavigationModal } from '../../navigation/NavigationModal';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import {
  fullWindowOrientations,
  MeasuredModalGeometry,
} from '../../layout/MeasuredModalRail';
import { useRailPreservingFullscreenPresentation } from '../../layout/useRailPreservingModal';
import InferenceDisclosureModalPanel from './InferenceDisclosureModalPanel';
import { useOverseasTransferChoice } from './useOverseasTransferChoice';

type InferenceDisclosureSheetProps = {
  readonly onDecision: (approved: boolean) => void;
  /** Optional dismiss handler when closing without choosing an action is distinct from declining. */
  readonly onDismiss?: () => void;
  readonly canRemember?: boolean;
} & (
  | {
      readonly request: OutboundProcessingRequest | null;
      readonly summary?: never;
      readonly onSaveLocal?: never;
    }
  | {
      readonly summary: SettingsDisclosureSummary;
      readonly request?: never;
      readonly onSaveLocal?: () => void;
    }
);

/** Recognize only the actual calendar request shape; other payloads retain an honest generic label. */
function isCalendarRequest(request: OutboundProcessingRequest): boolean {
  return request.payload.messages.some(message => {
    if (message.role !== 'user' || typeof message.content !== 'string')
      return false;
    try {
      const value: unknown = JSON.parse(message.content);
      if (
        !value ||
        typeof value !== 'object' ||
        !('candidates' in value) ||
        !Array.isArray(value.candidates)
      )
        return false;
      return (
        value.candidates.length > 0 &&
        value.candidates.every((item: unknown) => {
          if (!item || typeof item !== 'object' || !('event' in item))
            return false;
          const event = item.event;
          return (
            event &&
            typeof event === 'object' &&
            'title' in event &&
            typeof event.title === 'string' &&
            'startsAt' in event &&
            typeof event.startsAt === 'string'
          );
        })
      );
    } catch {
      return false;
    }
  });
}

/** Incomplete attachment previews stay blocked while every approval remains explicit. */
export default function InferenceDisclosureSheet({
  request,
  onDecision,
  onDismiss,
  canRemember = true,
  summary,
  onSaveLocal,
}: InferenceDisclosureSheetProps) {
  const presentation = useRailPreservingFullscreenPresentation(
    Boolean(request || summary),
  );
  const overseas = useOverseasTransferChoice();
  if (!request && !summary) return null;
  const calendar =
    !!request &&
    (request.consentScope?.purpose === 'calendar_classification' ||
      isCalendarRequest(request));

  return (
    <NavigationModal
      testID="inference-disclosure-modal"
      // The full window keeps the Duo rail, whose close button and the VoiceOver escape
      // gesture are the same denied decision as Cancel, never an implicit approval.
      presentationStyle={presentation.style}
      supportedOrientations={fullWindowOrientations}
      onRequestClose={() => (onDismiss ? onDismiss() : onDecision(false))}
      visible
    >
      <MeasuredModalGeometry>
        <InferenceDisclosureModalPanel
          request={request ?? undefined}
          onDecision={approved =>
            approved
              ? overseas.approve(() => onDecision(true))
              : onDecision(false)
          }
          overseas={overseas}
          onDismiss={onDismiss}
          canRemember={canRemember}
          calendar={calendar}
          summary={summary}
          presentation={presentation}
          localSaveAction={
            summary && onSaveLocal ? (
              <AppButton
                variant="neutral"
                title={t('modelSettings.saveWithoutNewSearchConsent')}
                onPress={onSaveLocal}
                testID="inference-disclosure-save-local"
              />
            ) : undefined
          }
        />
      </MeasuredModalGeometry>
    </NavigationModal>
  );
}
