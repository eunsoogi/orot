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

const documentIcons = {
  file: 'doc',
  material: 'doc',
  recording: 'waveform',
  health: 'heart',
} as const;

export type ComposerDocumentAttachment = Readonly<{
  kind: keyof typeof documentIcons;
  title: string;
  removeLabel: string;
  onRemove: () => void;
}>;

/** Metadata-only document cards and photo previews occupy one bounded, scrollable
 * row. Both appear together only when photos of an ended Send came back to a
 * composer that already held a document; what it held stays first. */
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
    <ScrollView
      horizontal
      keyboardShouldPersistTaps="handled"
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.row}
      testID="conversation-photo-tray"
    >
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
              name={documentIcons[document.kind]}
              color={appColors.secondary}
              size={compact ? 15 : 20}
            />
            <AppText numberOfLines={1} style={styles.title}>
              {document.title}
            </AppText>
          </View>
        </ConversationAttachmentTile>
      ))}
      {children}
    </ScrollView>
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
