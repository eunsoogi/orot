import { useEffect, type ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import { t } from '../../i18n';
import { navigationText } from '../../i18n/navigation';
import { appColors } from '../../layout/appColors';
import { AppSymbol } from '../../layout/AppSymbol';
import { AppText as Text } from '../../layout/AppText';
import {
  MeasuredModalCloseButton,
  useMeasuredModalClosePlacement,
} from '../../layout/MeasuredModalRail';
import SafeAreaLayout from '../../layout/SafeAreaLayout';
import type { RailPreservingFullscreenPresentation } from '../../layout/useRailPreservingModal';
import {
  disclosedModelName,
  type SettingsDisclosureSummary,
} from './settingsDisclosureSummary';
import { groupDisclosure } from './disclosureGroups';
import { inferenceConsentCopy } from './inferenceConsentCopy';
import { InferenceDisclosureFooter } from './InferenceDisclosureFooter';
import {
  InferenceDisclosureGroups,
  InferenceDisclosureNotices,
  InferenceDisclosureVendorNotices,
} from './InferenceDisclosureRows';
import { InferenceDisclosureRequestNotice } from './InferenceDisclosureRequestNotice';
import {
  InferenceDisclosurePreview,
  previewMessage,
} from './InferenceDisclosurePreview';
import { disclosureStyles } from './InferenceDisclosureStyles';
import type { OverseasTransferChoice } from './useOverseasTransferChoice';
import { useDisclosureFit, useOpenDisclosures } from './useDisclosureFit';

const styles = disclosureStyles;
interface InferenceDisclosureModalPanelProps {
  readonly request?: OutboundProcessingRequest;
  readonly onDecision: (approved: boolean) => void;
  readonly onDismiss?: () => void;
  readonly canRemember: boolean;
  readonly calendar: boolean;
  readonly summary?: SettingsDisclosureSummary;
  readonly localSaveAction?: ReactNode;
  readonly overseas: OverseasTransferChoice;
  readonly presentation?: RailPreservingFullscreenPresentation;
}

/** Lays out the consent on one page of the full window. */
export default function InferenceDisclosureModalPanel({
  request,
  onDecision,
  onDismiss,
  canRemember,
  calendar,
  summary,
  localSaveAction,
  overseas,
  presentation,
}: InferenceDisclosureModalPanelProps) {
  const realtimeResult =
    request?.providerId === 'openai-realtime' && !request.consentScope;
  // Exact Realtime results are one-shot disclosures, never remembered permissions.
  const remember = canRemember && !realtimeResult;
  const fit = useDisclosureFit();
  const { fold, set } = useOpenDisclosures(fit.overflow);
  const preview = fold('preview');
  const close = () => (onDismiss ? onDismiss() : onDecision(false));
  const insets = useSafeAreaInsets();
  const { rail, activateAccessibilityEscape } = useMeasuredModalClosePlacement(
    0,
    close,
    presentation,
    {
      testID: 'inference-disclosure-close',
      label: navigationText.close.accessibilityLabel,
      allowEscape: false,
    },
  );
  // The safe area already keeps the column off its own inset; add only what the
  // measured rail needs beyond it, so the scroll view itself still reaches the edge.
  const railGap = rail
    ? Math.max(rail.rail.laneWidth - insets[rail.rail.side], 0)
    : 0;
  useEffect(
    () =>
      set(
        'preview',
        realtimeResult ||
          (request?.consentScope?.purpose === 'public_web_search' &&
            !canRemember),
      ),
    [request, canRemember, realtimeResult, set],
  );
  const complete =
    summary !== undefined ||
    !!request?.payload.messages.every(
      message => previewMessage(message).complete,
    );
  const { providerId, modelId } = summary ?? request!;
  const chatGPT = providerId.startsWith('chatgpt-plan:');
  const copy = summary
    ? { ...summary, publicSearch: false, groups: groupDisclosure(summary) }
    : inferenceConsentCopy(request!);

  return (
    <View
      accessibilityViewIsModal
      onAccessibilityEscape={activateAccessibilityEscape}
      onLayout={fit.onWindowLayout}
      style={styles.window}
      testID="inference-disclosure-sheet"
    >
      <SafeAreaLayout
        outerScrollIndicator
        scrollable={fit.overflow}
        scrollContentStyle={styles.scrollEnd}
        scrollTestID="inference-disclosure-content"
      >
        <View
          style={[
            styles.page,
            rail?.rail.side === 'left'
              ? { paddingLeft: railGap }
              : { paddingRight: railGap },
          ]}
        >
          <View
            style={[styles.column, { paddingBottom: fit.paddingBottom }]}
            testID="inference-disclosure-column"
          >
            <View
              onLayout={fit.onBodyLayout}
              style={styles.body}
              testID="inference-disclosure-body"
            >
              <View>
                <Text accessibilityRole="header" style={styles.title}>
                  {summary?.title ??
                    t('medicalAppointments.inferenceDisclosure.title')}
                </Text>
                {copy.subtitle ? (
                  <Text style={styles.subtitle}>{copy.subtitle}</Text>
                ) : null}
              </View>
              <View style={[styles.card, styles.facts]}>
                <View style={styles.fact}>
                  <Text style={styles.label}>
                    {t('medicalAppointments.inferenceDisclosure.recipient')}
                  </Text>
                  <Text
                    style={styles.value}
                    testID="inference-disclosure-recipient"
                  >
                    {chatGPT && !summary
                      ? t('medicalAppointments.inferenceDisclosure.account')
                      : apiKeyRecipientDisplayName(copy.recipient)}
                  </Text>
                  {!summary && !chatGPT && !copy.publicSearch ? (
                    <Text style={styles.label}>{providerId}</Text>
                  ) : null}
                </View>
                {!copy.publicSearch ? (
                  <View style={styles.fact}>
                    <Text style={styles.label}>
                      {t(
                        'medicalAppointments.inferenceDisclosure.selectedModel',
                      )}
                    </Text>
                    <Text style={styles.value}>
                      {disclosedModelName(modelId)}
                    </Text>
                  </View>
                ) : null}
              </View>
              <InferenceDisclosureGroups groups={copy.groups} fold={fold} />
              <InferenceDisclosureVendorNotices
                notices={summary?.vendorNotices}
                fold={fold}
              />
              {summary ? (
                <View>
                  <InferenceDisclosureNotices
                    notice={summary.notice}
                    fold={fold}
                  />
                </View>
              ) : (
                <>
                  <Text style={styles.noticeBody}>
                    {calendar && !realtimeResult
                      ? t(
                          'medicalAppointments.inferenceDisclosure.calendarPurpose',
                        )
                      : t('medicalAppointments.inferenceDisclosure.reviewHint')}
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ expanded: preview.expanded }}
                    onPress={preview.onToggle}
                    ref={preview.ref}
                    style={styles.expand}
                    testID="inference-disclosure-expand"
                  >
                    <Text style={styles.expandText}>
                      {t('medicalAppointments.inferenceDisclosure.expand')}
                    </Text>
                    <AppSymbol
                      name={preview.expanded ? 'chevron.down' : 'chevron.right'}
                      size={16}
                      color={appColors.secondary}
                    />
                  </Pressable>
                  {request && preview.expanded ? (
                    <InferenceDisclosurePreview request={request} />
                  ) : null}
                  <InferenceDisclosureRequestNotice
                    remember={remember}
                    withdrawable={!realtimeResult}
                  />
                </>
              )}
              {!complete ? (
                <Text accessibilityRole="alert" style={styles.error}>
                  {t(
                    'medicalAppointments.inferenceDisclosure.blockedAttachment',
                  )}
                </Text>
              ) : null}
              {overseas.row}
            </View>
            <InferenceDisclosureFooter
              complete={complete && overseas.approvable}
              settings={summary !== undefined}
              approveLabel={summary?.approveLabel}
              cancelLabel={summary?.cancelLabel}
              onDecision={onDecision}
              localSaveAction={localSaveAction}
              columnWidth={fit.columnWidth}
              onLayout={fit.onFooterLayout}
            />
          </View>
        </View>
      </SafeAreaLayout>
      {rail ? <MeasuredModalCloseButton measurement={rail} /> : null}
    </View>
  );
}
