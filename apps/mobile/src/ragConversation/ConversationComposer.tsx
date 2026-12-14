import { useContext } from 'react';
import type { ReactNode } from 'react';
import { View, type ViewProps } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import {
  useNavigationContentInset,
  useNavigationOcclusion,
} from '../navigation/useNavigationContentInset';
import { ComposerGlassBackground } from './ComposerGlassBackground';
import { ComposerInlineActionContext } from './ComposerInlineAction';
import { ComposerField, ComposerFrame } from './ComposerField';
import { ConversationGlassAction } from './ConversationGlassAction';
import {
  ConversationPhotoAttachment,
  conversationPhotoTrayHeight,
  type ConversationPhotoAttachmentProps,
} from './ConversationPhotoAttachment';
import { styles } from './ConversationScreen.styles';
import { explicitConversationLiteratureRoute } from '../aiFeatures/integration/explicitConversationLiteratureRoute';
import type { NativeLiteratureReceiver } from './sceneNativeLiteratureDispatch';
import { getRagConversationCopy } from './copy';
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
  preflightError = '',
  cancelling = false,
  steeringControls,
  onSteer,
  steeringDisabled = false,
  ownsUnattachedTypedEntry,
  receiveNativeLiterature,
}: {
  readonly inputRef?: React.ComponentProps<
    typeof ConversationComposerInput
  >['inputRef'];
  readonly steeringControls?: ReactNode;
  readonly onSteer?: () => void;
  readonly steeringDisabled?: boolean;
  readonly ownsUnattachedTypedEntry?: () => boolean;
  readonly receiveNativeLiterature?: NativeLiteratureReceiver;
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
  readonly preflightError?: string;
  readonly photo?: Omit<
    ConversationPhotoAttachmentProps,
    'compact' | 'disabled' | 'children'
  >;
}) {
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
  // A draft changes the primary intent to steering, never an implicit cancellation.
  // An unready durable owner disables Send rather than falling back to Stop.
  const steering = busy && Boolean(value.trim()) && Boolean(onSteer);
  const stopAction = busy && !steering;
  const hasPhoto =
    photo?.hasPhoto ??
    (photo?.status === 'ready' ||
      photo?.status === 'transferring' ||
      Boolean(photo?.previewData));
  const trayHeight = hasPhoto ? conversationPhotoTrayHeight(compact) : 0;
  // This selects a text surface, never a model or permission. The private
  // original runtime still has to advertise its receiver and claim the tap.
  const typedEntryCurrent =
    !hasPhoto &&
    (!photo || photo.status === 'empty') &&
    ownsUnattachedTypedEntry?.() === true;
  const admittedTypedDraft =
    !busy &&
    !disabled &&
    typedEntryCurrent &&
    explicitConversationLiteratureRoute(value)
      ? value
      : undefined;
  const controls = (
    <>
      <ConversationComposerInput
        inputRef={inputRef}
        value={value}
        onChangeText={onChangeText}
        availableHeight={(maximumInputHeight ?? Infinity) - trayHeight}
        accessibilityLabel={copy.placeholder}
      />
      <ComposerInlineActionContext.Provider value={true}>
        {trailingAction}
      </ComposerInlineActionContext.Provider>
      <View style={styles.composerSendSlot}>
        <ConversationGlassAction
          busy={stopAction}
          admittedTypedDraft={admittedTypedDraft}
          typedEntryDraft={typedEntryCurrent ? value : undefined}
          typedGraphBusy={busy}
          receiveNativeLiterature={receiveNativeLiterature}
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
      {/* Long voice and attachment warnings need the full row; inline status can consume the editor's width. */}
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
      {preflightError ? (
        <Text
          accessibilityRole="alert"
          style={[styles.error, styles.composerRecovery]}
          testID="rag-conversation-error"
        >
          {preflightError}
        </Text>
      ) : null}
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
            disabled={disabled || busy}
          >
            {controls}
          </ConversationPhotoAttachment>
        ) : (
          <View style={styles.composerRow}>{controls}</View>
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
