import type { ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { t } from '../i18n';
import { AppSymbol } from '../layout/AppSymbol';
import { AppText } from '../layout/AppText';
import { appColors } from '../layout/appColors';
import { appSpacing } from '../layout/appSpacing';
import { appFontSizes } from '../layout/appTypography';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
import { materialShareDeleteActions } from '../layout/SwipeActionIconTiles';
import { isDeletionStopped } from '../storage/stoppedSourceDeletions';
import type { MedicalDocumentSourceRecord } from './medicalDocumentImportService';

const fitTile = {
  numberOfLines: 4,
  adjustsFontSizeToFit: true,
  minimumFontScale: 0.75,
} as const;

/** Keeps resting tile geometry while exposing progressive trailing Delete via the shared swipe host. */
export function MedicalDocumentLibraryTile({
  document,
  index,
  title,
  date,
  photo,
  side,
  largeText,
  disabled,
  thumbnail,
  accessory,
  revealed,
  onRevealedChange,
  onOpen,
  onDelete,
}: {
  readonly document: MedicalDocumentSourceRecord;
  readonly index: number;
  readonly title: string;
  readonly date: string;
  readonly photo: boolean;
  readonly side: number;
  readonly largeText: boolean;
  readonly disabled: boolean;
  readonly thumbnail: ReactNode;
  readonly accessory: ReactNode;
  readonly revealed: boolean;
  readonly onRevealedChange: (open: boolean) => void;
  readonly onOpen: () => void;
  readonly onDelete?: () => void;
}) {
  // Only rows carrying an exact stored content hash may attach a destructive swipe tile.
  const canSwipeDelete = Boolean(onDelete && document.contentHash);
  const deleteLabel = t('medicalDocument.delete.action');
  // Its text and picture stay closed; opening it offers only a new deletion.
  const failure = isDeletionStopped(document)
    ? t('medicalDocument.delete.failed')
    : null;
  const symbol =
    failure && !largeText ? null : (
      <AppSymbol
        name={photo ? 'photo' : 'doc.text'}
        color={appColors.primary}
        size={26}
      />
    );
  const tile = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[
        title,
        t('medicalDocument.source.importedAt', { date }),
        failure,
      ]
        .filter(Boolean)
        .join(', ')}
      accessibilityActions={
        canSwipeDelete && !disabled
          ? [{ name: 'delete', label: deleteLabel }]
          : undefined
      }
      onAccessibilityAction={
        canSwipeDelete && !disabled
          ? event => {
              if (event.nativeEvent.actionName === 'delete') onDelete?.();
            }
          : undefined
      }
      disabled={disabled}
      onPress={onOpen}
      testID={`medical-document-source-${index}`}
      style={[
        styles.tile,
        largeText
          ? [styles.readingTile, { width: side }]
          : { width: side, height: side },
      ]}
    >
      {largeText ? (
        <View style={styles.preview}>
          {symbol}
          {thumbnail}
        </View>
      ) : (
        symbol
      )}
      <View style={largeText && styles.readingTitle}>
        <AppText
          allowFontScaling
          style={[styles.title, largeText && styles.readingTitle]}
          numberOfLines={largeText ? undefined : failure ? 1 : 2}
        >
          {title}
        </AppText>
        {failure ? (
          // The square tile keeps its size, so larger text must still fit in it.
          <AppText
            style={[styles.failure, largeText && styles.readingFailure]}
            {...(largeText ? {} : fitTile)}
          >
            {failure}
          </AppText>
        ) : null}
      </View>
      {!largeText && thumbnail}
    </Pressable>
  );

  const body = canSwipeDelete ? (
    <MaterialLibrarySwipeRow
      flushFace
      disabled={disabled}
      divider={false}
      revealed={revealed}
      onRevealedChange={onRevealedChange}
      testID={`medical-document-swipe-${document.id}`}
      faceTestID={`medical-document-source-${index}-face`}
      tileTestID={`medical-document-delete-slot-${document.id}`}
      actions={materialShareDeleteActions({
        label: deleteLabel,
        onPress: () => onDelete?.(),
        testID: `medical-document-delete-${document.id}`,
      })}
    >
      {tile}
    </MaterialLibrarySwipeRow>
  ) : (
    tile
  );

  if (largeText) {
    return (
      <>
        {body}
        {accessory}
      </>
    );
  }
  return accessory == null && !canSwipeDelete ? (
    body
  ) : (
    <View style={{ width: side, height: side }}>
      {body}
      {accessory}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    backgroundColor: appColors.surface,
    justifyContent: 'center',
    alignItems: 'center',
    gap: appSpacing.tight,
    paddingHorizontal: appSpacing.tight,
    overflow: 'hidden',
  },
  readingTile: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    paddingHorizontal: appSpacing.md,
    paddingVertical: appSpacing.md,
    gap: appSpacing.md,
  },
  preview: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  readingTitle: { flex: 1, textAlign: 'auto' },
  failure: {
    color: appColors.danger,
    fontSize: appFontSizes.caption,
    textAlign: 'center',
  },
  readingFailure: { textAlign: 'auto' },
  title: {
    textAlign: 'center',
    fontSize: appFontSizes.footnote,
    fontWeight: '600',
  },
});
