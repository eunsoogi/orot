import { useLayoutEffect, useState, type ReactNode } from 'react';
import { Image, Pressable, StyleSheet, View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { t } from '../i18n';
import { ConversationPhotoViewer } from './ConversationPhotoViewer';
import { ComposerInlineAction } from './ComposerInlineAction';
import { styles as composerStyles } from './ConversationScreen.styles';
import type { PhotoDraftFailure } from './conversationPhotoTypes';
import { appSpacing } from '../layout/appSpacing';
import { appRadii } from '../layout/appRadii';

const defaultThumbnailSize = 72;
const compactThumbnailSize = 56;

export function conversationPhotoTrayHeight(compact: boolean) {
  return (compact ? compactThumbnailSize : defaultThumbnailSize) + 14;
}

export interface ConversationPhotoAttachmentProps {
  readonly status: 'empty' | 'preparing' | 'ready' | 'transferring' | 'error';
  readonly previewData?: string;
  readonly previewGroup?: readonly string[];
  readonly onRemoveAt?: (index: number) => void;
  readonly deliveryReady?: boolean;
  readonly deliveryMode?: 'ocr' | 'image';
  readonly hasPhoto?: boolean;
  readonly errorReason?: PhotoDraftFailure;
  readonly cleanupPending?: boolean;
  readonly onRetryCleanup?: () => void;
  readonly disabled?: boolean;
  readonly compact?: boolean;
  readonly pickerDisabled?: boolean;
  readonly pickerAnchor?: React.ComponentProps<
    typeof ComposerInlineAction
  >['anchorRef'];
  readonly pickerCopy?: { label: string; hint?: string };
  readonly sendingInTranscript?: boolean;
  readonly onSelect: () => void;
  readonly onRemove: () => void;
  readonly children?: ReactNode;
}

/** Renders only draft controls; selecting a photo never triggers a conversation send. */
export function ConversationPhotoAttachment({
  status,
  previewData,
  previewGroup,
  onRemoveAt,
  deliveryReady = false,
  deliveryMode,
  hasPhoto = status === 'ready' ||
    status === 'transferring' ||
    Boolean(previewData),
  errorReason,
  cleanupPending = false,
  onRetryCleanup,
  disabled = false,
  compact = false,
  pickerDisabled = false,
  pickerAnchor,
  pickerCopy = {
    label: t('ragConversation.photo.select'),
    hint: t('ragConversation.photo.selectHint'),
  },
  sendingInTranscript = false,
  onSelect,
  onRemove,
  children,
}: ConversationPhotoAttachmentProps) {
  const viewableURI =
    hasPhoto && status === 'ready' && deliveryMode === 'image' && !disabled
      ? previewData
      : undefined;
  const previews = previewGroup ?? [previewData];
  const [openedURI, setOpenedURI] = useState<string>();
  // Removal, replacement or a retired composer closes the in-memory viewer.
  useLayoutEffect(() => setOpenedURI(undefined), [viewableURI, previewGroup]);
  const closeViewer = () => setOpenedURI(undefined);
  const selectDisabled =
    disabled ||
    pickerDisabled ||
    status === 'preparing' ||
    status === 'transferring';
  const errorKeys = {
    unsupported: 'ragConversation.photo.unsupported',
    empty: 'ragConversation.photo.empty',
    protection: 'ragConversation.photo.protection',
    unavailable: 'ragConversation.photo.pickerUnavailable',
  } as const;
  return (
    <View>
      {viewableURI && openedURI && previews.includes(openedURI) ? (
        <ConversationPhotoViewer photoURI={openedURI} onClose={closeViewer} />
      ) : null}
      {hasPhoto ? (
        <View style={styles.previewRow} testID="conversation-photo-tray">
          {previews.map((uri, index) => (
            <View
              key={index}
              style={[
                styles.previewFrame,
                compact && styles.compactPreviewFrame,
              ]}
            >
              {uri ? (
                <Pressable
                  accessible={Boolean(viewableURI)}
                  accessibilityRole="button"
                  accessibilityLabel={t('ragConversation.photo.openFullScreen')}
                  disabled={!viewableURI}
                  onPress={() => setOpenedURI(uri)}
                  style={styles.preview}
                >
                  <Image
                    accessibilityLabel={t('ragConversation.photo.preview')}
                    resizeMode="cover"
                    source={{ uri }}
                    style={styles.preview}
                    testID="conversation-photo-preview"
                  />
                </Pressable>
              ) : (
                <AppSymbol name="photo" color={appColors.secondary} />
              )}
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('ragConversation.photo.remove')}
                disabled={disabled}
                accessibilityState={{ disabled }}
                onPress={onRemoveAt ? () => onRemoveAt(index) : onRemove}
                style={styles.removeTarget}
              >
                <View pointerEvents="none" style={styles.removeIcon}>
                  <AppSymbol name="xmark" color={appColors.text} size={13} />
                </View>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      {/* Preparation still locks the controls; image transfer disclosure stays in settings consent. */}
      {(status === 'transferring' && !sendingInTranscript) ||
      status === 'error' ? (
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          {t(
            status === 'transferring'
              ? 'ragConversation.photo.transferring'
              : errorReason
                ? errorKeys[errorReason]
                : 'ragConversation.photo.error',
          )}
        </Text>
      ) : null}
      {status === 'ready' && (!deliveryReady || !deliveryMode) ? (
        <Text accessibilityLiveRegion="polite" style={styles.status}>
          {t('ragConversation.photo.unavailable')}
        </Text>
      ) : null}
      {status === 'ready' && deliveryReady && deliveryMode === 'ocr' ? (
        <Text style={styles.status}>
          {t('ragConversation.photo.ocrDisclosure')}
        </Text>
      ) : null}
      {cleanupPending && onRetryCleanup ? (
        <View>
          <Text accessibilityLiveRegion="polite" style={styles.status}>
            {t('ragConversation.photo.cleanupFailed')}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t('ragConversation.photo.retryCleanup')}
            disabled={disabled}
            accessibilityState={{ disabled }}
            onPress={onRetryCleanup}
            style={styles.retry}
          >
            <Text>{t('ragConversation.photo.retryCleanup')}</Text>
          </Pressable>
        </View>
      ) : null}
      <View style={composerStyles.composerRow}>
        <ComposerInlineAction
          anchorRef={pickerAnchor}
          accessibilityRole="button"
          accessibilityLabel={pickerCopy.label}
          accessibilityHint={pickerCopy.hint}
          accessibilityState={{ disabled: selectDisabled }}
          disabled={selectDisabled}
          onPress={onSelect}
          style={[composerStyles.composerSendSlot, composerStyles.send]}
          symbolName="plus"
        />
        {children}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  previewRow: {
    flexDirection: 'row',
    gap: appSpacing.sm,
    paddingTop: appSpacing.compact,
    paddingHorizontal: appSpacing.md,
    paddingBottom: appSpacing.xs,
  },
  previewFrame: {
    width: defaultThumbnailSize,
    height: defaultThumbnailSize,
    borderRadius: appRadii.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
  },
  preview: { width: '100%', height: '100%' },
  compactPreviewFrame: {
    width: compactThumbnailSize,
    height: compactThumbnailSize,
  },
  removeTarget: {
    position: 'absolute',
    top: 0,
    right: 0,
    width: 44,
    height: 44,
    alignItems: 'flex-end',
    padding: appSpacing.xs,
  },
  removeIcon: {
    width: 22,
    height: 22,
    borderRadius: appRadii.full,
    backgroundColor: appColors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  retry: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginHorizontal: appSpacing.md,
  },
  status: { color: appColors.secondary, paddingHorizontal: appSpacing.md },
});
