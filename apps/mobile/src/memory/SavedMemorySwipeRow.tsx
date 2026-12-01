import { formatDateTime, t } from '../i18n';
import { MaterialLibraryRow } from '../layout/MaterialLibraryRows';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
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
  onDelete,
  onOpen,
}: {
  row: SavedMemory;
  enabled: boolean;
  disabled: boolean;
  revealed: boolean;
  onReveal: (open: boolean) => void;
  divider: boolean;
  onDelete: () => void;
  onOpen?: () => void;
}) {
  const history = isHistoryMemory(row);
  const swipable = enabled;
  const canDelete = swipable && !disabled;
  const entry = (
    <MaterialLibraryRow
      testID={`saved-memory-entry-${row.id}`}
      divider={divider}
      insideSwipeFace={swipable}
      title={row.text.replace(/\s+/g, ' ').trim()}
      titleNumberOfLines={2}
      summary={
        history
          ? manualHistoryEffectiveDateLabel(row.record.effectiveDate) +
            ' · ' +
            manualHistoryReviewLabel(row.record)
          : t('savedMemory.savedAt', {
              date: formatDateTime(new Date(row.createdAt)),
            })
      }
      accessibilityHint={t('savedMemory.openDetail')}
      // VoiceOver can request the same protected confirmation from the row.
      accessibilityActions={
        canDelete
          ? [{ name: 'delete', label: t('savedMemory.delete') }]
          : undefined
      }
      onAccessibilityAction={
        canDelete
          ? event => {
              if (event.nativeEvent.actionName === 'delete') onDelete();
            }
          : undefined
      }
      onPress={onOpen}
    />
  );
  if (!swipable) return entry;
  return (
    <MaterialLibrarySwipeRow
      disabled={disabled}
      divider={divider}
      revealed={revealed}
      onRevealedChange={onReveal}
      testID={`saved-memory-swipe-${row.id}`}
      faceTestID={`saved-memory-entry-${row.id}-face`}
      actions={[
        {
          label: t('savedMemory.delete'),
          onPress: onDelete,
          symbol: 'trash',
          tone: 'destructive',
          testID: `saved-memory-delete-${row.id}`,
        },
      ]}
    >
      {entry}
    </MaterialLibrarySwipeRow>
  );
}
