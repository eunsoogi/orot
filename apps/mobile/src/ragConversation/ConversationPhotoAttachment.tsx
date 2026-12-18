import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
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

import {
  ConversationAttachmentTray,
  ConversationAttachmentTile,
  type ComposerDocumentAttachment,
} from './ConversationAttachmentTray';

const standalonePreviewWindow = {};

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
  readonly renderAccessories?: (
    contents: ReactNode,
    viewer: ReactNode,
  ) => ReactNode;
  readonly previewWindow?: object | null;
  readonly documents?: readonly ComposerDocumentAttachment[];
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
  documents,
  renderAccessories,
  previewWindow = standalonePreviewWindow,
}: ConversationPhotoAttachmentProps) {
  const viewableURI =
    hasPhoto && status === 'ready' && deliveryMode === 'image' && !disabled
      ? previewData
      : undefined;
  const previews = previewGroup ?? [previewData];
  const previewSession = useMemo(
    () => previewWindow && { previewWindow, viewableURI, previewGroup },
    [previewWindow, viewableURI, previewGroup],
  );
  const livePreview = useRef(previewSession);
  const [opened, setOpened] = useState<{
    session: typeof previewSession;
    uri: string;
  }>();
  // A removed host must lose its zoom state before the thumbnail can move.
  useLayoutEffect(() => {
    livePreview.current = previewSession;
    setOpened(undefined);
    return () => {
      livePreview.current = null;
    };
  }, [previewSession]);
  const closeViewer = () =>
    setOpened(current => (current === opened ? undefined : current));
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
  const viewer =
    viewableURI &&
    opened &&
    previewSession &&
    opened.session === previewSession &&
    previews.includes(opened.uri) ? (
      <ConversationPhotoViewer photoURI={opened.uri} onClose={closeViewer} />
    ) : null;
  const accessories = (
    <>
      <ConversationAttachmentTray compact={compact} documents={documents}>
        {hasPhoto
          ? previews.map((uri, index) => (
              <ConversationAttachmentTile
                key={index}
                compact={compact}
                disabled={disabled}
                removeLabel={t('ragConversation.photo.remove')}
                onRemove={onRemoveAt ? () => onRemoveAt(index) : onRemove}
              >
                {uri ? (
                  <Pressable
                    accessible={Boolean(viewableURI)}
                    accessibilityRole="button"
                    accessibilityLabel={t(
                      'ragConversation.photo.openFullScreen',
                    )}
                    disabled={!viewableURI}
                    onPress={() => {
                      if (
                        previewSession &&
                        livePreview.current === previewSession
                      )
                        setOpened({ session: previewSession, uri });
                    }}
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
              </ConversationAttachmentTile>
            ))
          : null}
      </ConversationAttachmentTray>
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
    </>
  );
  return (
    <View>
      {renderAccessories ? (
        renderAccessories(accessories, viewer)
      ) : (
        <>
          {viewer}
          {accessories}
        </>
      )}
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
  preview: { width: '100%', height: '100%' },
  retry: {
    minHeight: 44,
    justifyContent: 'center',
    alignSelf: 'flex-start',
    marginHorizontal: appSpacing.md,
  },
  status: { color: appColors.secondary, paddingHorizontal: appSpacing.md },
});
