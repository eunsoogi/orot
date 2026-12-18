import type { ComposerInputInstance } from './ConversationComposerInput';
import { useConversationComposerAccessoryLayout } from './useConversationComposerAccessoryLayout';
import {
  ConversationAttachmentTray,
  conversationAttachmentTrayHeight,
  type ComposerDocumentAttachment,
} from './ConversationAttachmentTray';
import { useContext, useRef } from 'react';
import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import {
  useNavigationContentInset,
  useNavigationOcclusion,
} from '../navigation/useNavigationContentInset';
import { ComposerGlassBackground } from './ComposerGlassBackground';
import { ComposerInlineActionContext } from './ComposerInlineAction';
import { ComposerPreflightAccessory } from './ComposerPreflightNotice';
import { ComposerField, ComposerFrame } from './ComposerField';
import { ConversationGlassAction } from './ConversationGlassAction';
import {
  ConversationPhotoAttachment,
  type ConversationPhotoAttachmentProps,
} from './ConversationPhotoAttachment';
import { styles } from './ConversationScreen.styles';
import { getRagConversationCopy } from './copy';
import { ConversationComposerFocus } from './ConversationComposerFocus';
import { ConversationComposerInput } from './ConversationComposerInput';
import {
  OverviewComposerKeyboardGap,
  OverviewComposerOmitsFooter,
} from './ConversationOverviewContent';

/** Bounds the multiline editor so the history and action retain usable space. */
export function ConversationComposer({
  inputRef,
  value,
  busy,
  onChangeText,
  onSend,
  onCancel,
  onLayout,
  compact = false,
  maximumInputHeight,
  disabled = false,
  photo,
  trailingAction,
  status = '',
  documents,
  preflightError = '',
  isNoticeCurrent,
  attachmentOwner,
  retryAnswer,
  cancelling = false,
  steeringControls,
  onSteer,
  steeringDisabled = false,
}: {
  readonly inputRef?: React.ComponentProps<
    typeof ConversationComposerInput
  >['inputRef'];
  readonly steeringControls?: ReactNode;
  readonly onSteer?: () => void;
  readonly steeringDisabled?: boolean;
  readonly value: string;
  readonly busy: boolean;
  /** Acknowledgment only: the request owner retains commit/settlement ownership. */
  readonly cancelling?: boolean;
  readonly onChangeText: (value: string) => void;
  readonly onSend: () => void;
  readonly onCancel: () => void;
  readonly onLayout?: ViewProps['onLayout'];
  readonly compact?: boolean;
  readonly maximumInputHeight?: number;
  readonly disabled?: boolean;
  /** A separately owned action shares the trailing row without owning the surface. */
  readonly trailingAction?: ReactNode;
  readonly status?: string;
  readonly documents?: readonly ComposerDocumentAttachment[];
  readonly preflightError?: string;
  readonly isNoticeCurrent?: () => boolean;
  readonly attachmentOwner?: unknown;
  readonly retryAnswer?: () => void;
  readonly photo?: Omit<
    ConversationPhotoAttachmentProps,
    'compact' | 'disabled' | 'children' | 'renderAccessories' | 'previewWindow'
  >;
}) {
  const localInput = useRef<ComposerInputInstance>(null);
  const scopedInput = useContext(ConversationComposerFocus);
  const editor = inputRef ?? scopedInput ?? localInput;
  const navigationInset = useNavigationContentInset(compact ? 0 : 4);
  const copy = getRagConversationCopy();
  const omitFooter = useContext(OverviewComposerOmitsFooter);
  const occlusion = useNavigationOcclusion();
  // A side rail reserves the measured home edge, not another action inset.
  const overviewBottom =
    omitFooter && occlusion.placement === 'right'
      ? occlusion.contentBottomSafeInset
      : undefined;
  const gap = useContext(OverviewComposerKeyboardGap);
  const stopping = busy && cancelling;
  // An authored draft steers instead of stopping; unavailable steering never falls back to Stop.
  const steering = busy && Boolean(value.trim()) && Boolean(onSteer);
  const stopAction = busy && !steering;
  const hasPhoto =
    photo?.hasPhoto ??
    (photo?.status === 'ready' ||
      photo?.status === 'transferring' ||
      Boolean(photo?.previewData));
  const trayHeight =
    hasPhoto || documents?.length
      ? conversationAttachmentTrayHeight(compact)
      : 0;
  const retry =
    !busy && (!photo || photo.status === 'empty') ? retryAnswer : undefined;
  const accessoryLayout = useConversationComposerAccessoryLayout({
    warning: preflightError,
    retry: Boolean(retry),
    fieldBudget: maximumInputHeight,
    trayHeight,
    attachmentIdentity: documents?.map(doc => doc.kind).join(',') ?? '',
    attachmentOwner:
      attachmentOwner ?? photo?.previewGroup ?? photo?.previewData,
    editor: typeof editor === 'function' ? localInput : editor,
    isCurrent: isNoticeCurrent,
  });
  const accessories = (attachment: ReactNode, viewer?: ReactNode) =>
    accessoryLayout.render(
      <ComposerPreflightAccessory
        message={preflightError}
        retry={retry}
        retryDisabled={disabled || stopping}
      >
        {attachment}
      </ComposerPreflightAccessory>,
      viewer,
    );
  const controls = (
    <>
      <ConversationComposerInput
        inputRef={editor}
        value={value}
        onChangeText={onChangeText}
        availableHeight={accessoryLayout.available}
        accessibilityLabel={copy.placeholder}
      />
      <ComposerInlineActionContext.Provider value={true}>
        {trailingAction}
      </ComposerInlineActionContext.Provider>
      {accessoryLayout.opener}
      <View style={styles.composerSendSlot}>
        <ConversationGlassAction
          busy={stopAction}
          label={
            stopping ? copy.cancelling : stopAction ? copy.cancel : copy.send
          }
          // A pending or failed attachment must not turn an intended photo send into text-only delivery.
          disabled={
            stopping ||
            (steering && steeringDisabled) ||
            (!busy &&
              (disabled ||
                (!value.trim() &&
                  !(
                    photo?.status === 'ready' &&
                    photo.deliveryReady &&
                    Boolean(photo.deliveryMode)
                  )) ||
                photo?.status === 'preparing' ||
                photo?.status === 'transferring' ||
                photo?.status === 'error' ||
                (photo?.status === 'ready' &&
                  (!photo.deliveryReady || !photo.deliveryMode))))
          }
          onPress={() => {
            // Guard the current callback as well as the native disabled state.
            if (stopping || (steering && steeringDisabled)) return;
            if (steering) onSteer?.();
            else (busy ? onCancel : onSend)();
          }}
        />
      </View>
    </>
  );
  return (
    <ComposerFrame
      style={[
        styles.composerArea,
        compact && styles.compactComposerArea,
        navigationInset,
        {
          paddingBottom: Math.max(
            overviewBottom ?? navigationInset.paddingBottom,
            gap,
          ),
        },
      ]}
      testID="rag-conversation-composer"
      onLayout={onLayout}
    >
      {/* Keep transient voice status out of the editable row. */}
      {stopping ? (
        <Text accessibilityLiveRegion="polite" style={styles.composerStatus}>
          {copy.cancelling}
        </Text>
      ) : null}
      {status ? (
        <Text accessibilityLiveRegion="polite" style={styles.composerStatus}>
          {status}
        </Text>
      ) : null}
      {steeringControls}
      <ComposerField
        occupied={Boolean(
          stopping || status || steeringControls || preflightError,
        )}
      >
        <ComposerGlassBackground testID="rag-conversation-composer-glass" />
        {photo ? (
          <ConversationPhotoAttachment
            {...photo}
            compact={compact}
            documents={documents}
            renderAccessories={accessories}
            previewWindow={accessoryLayout.previewWindow}
            disabled={disabled || busy}
          >
            {controls}
          </ConversationPhotoAttachment>
        ) : (
          <>
            {accessories(
              <ConversationAttachmentTray
                compact={compact}
                documents={documents}
              />,
            )}
            <View style={styles.composerRow}>{controls}</View>
          </>
        )}
      </ComposerField>
      {!compact && !omitFooter ? (
        <Text style={[styles.disclaimer, styles.composerDisclaimer]}>
          {copy.disclaimer}
        </Text>
      ) : null}
    </ComposerFrame>
  );
}
