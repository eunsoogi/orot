import { View } from 'react-native';
import { formatDateTime, t } from '../i18n';
import { MaterialLibraryRow } from '../layout/MaterialLibraryRows';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
import { materialShareDeleteActions } from '../layout/SwipeActionIconTiles';
import type { SavedMemoryShareTarget } from './savedMemoryShare';
import {
  manualHistoryEffectiveDateLabel,
  manualHistoryReviewLabel,
} from '../manualHistory/manualHistoryLabels';
import { isHistoryMemory, type SavedMemory } from './unifiedSavedMemories';

export function SavedMemorySwipeRow({
  row,
  enabled,
  disabled,
  revealed,
  onReveal,
  divider,
  share,
  onShare,
  onDelete,
  onAccessibleDelete,
  onOpen,
}: {
  row: SavedMemory;
  enabled: boolean;
  disabled: boolean;
  revealed: boolean;
  onReveal: (open: boolean) => void;
  divider: boolean;
  share?: SavedMemoryShareTarget;
  onShare?: (target: SavedMemoryShareTarget) => void;
  onDelete: () => void;
  onAccessibleDelete?: () => void;
  onOpen?: () => void;
}) {
  const history = isHistoryMemory(row);
  // One place says it for every kind of row that AI may not use.
  const notReused = history
    ? row.notReused
    : 'historicalSnapshot' in row && row.historicalSnapshot;
  const swipable = enabled;
  const canDelete = swipable && !disabled && !!onAccessibleDelete;
  const selected =
    swipable && history && onOpen && onShare && share?.row === row
      ? share
      : undefined;
  // Only the exact attached target can add Share to the shared presentation.
  const shareTile = selected && {
    label: t('savedMemory.share'),
    onPress: () => onShare?.(selected),
    testID: `saved-memory-share-${row.id}`,
  };
  const deleteTile = {
    label: t('savedMemory.delete'),
    onPress: onDelete,
    testID: `saved-memory-delete-${row.id}`,
  };
  const accessible = [
    ...(shareTile && !disabled
      ? [{ name: 'share', label: shareTile.label }]
      : []),
    ...(canDelete ? [{ name: 'delete', label: deleteTile.label }] : []),
  ];
  const entry = (
    <MaterialLibraryRow
      testID={`saved-memory-entry-${row.id}`}
      divider={divider}
      insideSwipeFace={swipable}
      title={row.text.replace(/\s+/g, ' ').trim()}
      titleNumberOfLines={2}
      summary={
        (history
          ? manualHistoryEffectiveDateLabel(row.record.effectiveDate) +
            ' ' +
            manualHistoryReviewLabel(row.record)
          : t('savedMemory.savedAt', {
              date: formatDateTime(new Date(row.createdAt)),
            })) + (notReused ? ` · ${t('savedMemory.notReused')}` : '')
      }
      accessibilityHint={t('savedMemory.openDetail')}
      accessibilityActions={accessible.length ? accessible : undefined}
      onAccessibilityAction={
        accessible.length
          ? event => {
              if (canDelete && event.nativeEvent.actionName === 'delete')
                onAccessibleDelete();
              if (event.nativeEvent.actionName === 'share')
                shareTile?.onPress();
            }
          : undefined
      }
      onPress={onOpen}
    />
  );
  if (!swipable) return entry;
  const swipe = (
    <MaterialLibrarySwipeRow
      disabled={disabled}
      divider={divider}
      revealed={revealed}
      onRevealedChange={onReveal}
      testID={`saved-memory-swipe-${row.id}`}
      faceTestID={`saved-memory-entry-${row.id}-face`}
      actions={materialShareDeleteActions(deleteTile, shareTile)}
    >
      {entry}
    </MaterialLibrarySwipeRow>
  );
  // A new read, even with the same identifier, cannot inherit a queued
  // native callback or an earlier attachment's visibility.
  return selected ? (
    <View
      key={selected.attachment}
      collapsable={false}
      testID={`saved-memory-share-host-${selected.attachment}`}
    >
      {swipe}
    </View>
  ) : (
    swipe
  );
}
