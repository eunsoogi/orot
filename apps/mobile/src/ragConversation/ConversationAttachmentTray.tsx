import type { ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appRadii } from '../layout/appRadii';
import { appSpacing } from '../layout/appSpacing';
import { appTypography } from '../layout/appTypography';

const thumbnail = { normal: 72, compact: 56 } as const;
const stripPadding = appSpacing.compact + appSpacing.xs;

export function conversationAttachmentTrayHeight(compact: boolean) {
  return (compact ? thumbnail.compact : thumbnail.normal) + stripPadding;
}

export type ComposerDocumentAttachment = Readonly<{
  kind: 'file' | 'material' | 'recording';
  title: string;
  removeLabel: string;
  onRemove: () => void;
  status?: string;
}>;

/** Photo previews and metadata-only document cards occupy one bounded, scrollable row. */
export function ConversationAttachmentTray({
  compact,
  documents,
  children,
}: {
  compact: boolean;
  documents?: readonly ComposerDocumentAttachment[];
  children?: ReactNode;
}) {
  if (!children && !documents?.length) return null;
  return (
    <>
      <ScrollView
        horizontal
        keyboardShouldPersistTaps="handled"
        showsHorizontalScrollIndicator={false}
        style={styles.strip}
        contentContainerStyle={styles.row}
        testID="conversation-photo-tray"
      >
        {children}
        {documents?.map(document => (
          <ConversationAttachmentTile
            key={document.kind}
            compact={compact}
            testID={`conversation-${document.kind}-selection`}
            removeTestID={`conversation-${document.kind}-remove`}
            removeLabel={document.removeLabel}
            onRemove={document.onRemove}
          >
            <View style={styles.metadata}>
              <AppSymbol
                name={document.kind === 'recording' ? 'waveform' : 'doc'}
                color={appColors.secondary}
                size={compact ? 15 : 20}
              />
              <AppText numberOfLines={1} style={styles.title}>
                {document.title}
              </AppText>
            </View>
          </ConversationAttachmentTile>
        ))}
      </ScrollView>
      {documents?.map(document =>
        document.status ? (
          <AppText
            key={document.kind}
            accessibilityRole="alert"
            style={styles.status}
          >
            {document.status}
          </AppText>
        ) : null,
      )}
    </>
  );
}

export function ConversationAttachmentTile({
  compact,
  removeLabel,
  onRemove,
  disabled,
  testID,
  removeTestID,
  children,
}: {
  compact: boolean;
  removeLabel: string;
  onRemove: () => void;
  disabled?: boolean;
  testID?: string;
  removeTestID?: string;
  children: ReactNode;
}) {
  return (
    <View
      style={[styles.frame, compact && styles.compactFrame]}
      testID={testID ?? 'conversation-photo-card'}
    >
      {children}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={removeLabel}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onRemove}
        style={styles.removeTarget}
        testID={removeTestID}
      >
        <View pointerEvents="none" style={styles.removeIcon}>
          <AppSymbol name="xmark" color={appColors.text} size={13} />
        </View>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  strip: { flexGrow: 0 },
  row: {
    flexDirection: 'row',
    gap: appSpacing.sm,
    paddingTop: appSpacing.compact,
    paddingHorizontal: appSpacing.md,
    paddingBottom: appSpacing.xs,
  },
  frame: {
    width: thumbnail.normal,
    height: thumbnail.normal,
    borderRadius: appRadii.md,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: appColors.surface,
  },
  compactFrame: { width: thumbnail.compact, height: thumbnail.compact },
  metadata: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'flex-end',
    height: '100%',
    paddingHorizontal: appSpacing.xs,
    paddingBottom: appSpacing.xs,
  },
  title: { ...appTypography.caption, color: appColors.text },
  status: { color: appColors.secondary, paddingHorizontal: appSpacing.md },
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
});
