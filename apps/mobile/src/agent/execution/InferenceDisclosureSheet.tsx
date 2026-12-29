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
import { requestContent, summaryContent } from './disclosureContent';
import { useDisclosureItems } from './useDisclosureItems';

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
  const choice = useDisclosureItems(request ?? summary ?? null);
  if (!request && !summary) return null;
  const calendar =
    !!request &&
    (request.consentScope?.purpose === 'calendar_classification' ||
      isCalendarRequest(request));
  // Exact Realtime results are one-shot disclosures, never remembered permissions.
  const realtimeResult =
    request?.providerId === 'openai-realtime' && !request.consentScope;
  const remember = canRemember && !realtimeResult;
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
          content={
            summary
              ? summaryContent(summary)
              : requestContent(request!, calendar && !realtimeResult, remember)
          }
          request={request ?? undefined}
          remember={remember}
          choice={choice}
          onApprove={() => choice.approve(() => onDecision(true))}
          onCancel={() => onDecision(false)}
          onClose={close}
          cancelLabel={summary?.cancelLabel}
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
