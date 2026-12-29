import { Platform, Pressable, View } from 'react-native';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { isDeletionStopped } from '../storage/stoppedSourceDeletions';
import { TrailingSwipeAction } from '../layout/TrailingSwipeAction';
import { materialShareDeleteActions } from '../layout/SwipeActionIconTiles';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';
import type { RecordingLibrarySummary } from './recordingLibraryService';
import { RecordingLibraryRowFace } from './RecordingLibraryRowFace';
import { useRecordingAccessibleSwipe } from './useRecordingAccessibleSwipe';

interface RecordingLibrarySummaryRowProps {
  readonly summary: RecordingLibrarySummary;
  readonly disabled: boolean;
  readonly materialRow: boolean;
  readonly divider: boolean;
  readonly onOpen: () => void;
  readonly onPlay: () => void;
  readonly onShare?: () => void;
  readonly onDelete: () => void;
  readonly revealed: boolean;
  readonly onRevealedChange: (revealed: boolean) => void;
}

function reviewLabel(summary: RecordingLibrarySummary): string | undefined {
  if (isDeletionStopped(summary.source))
    return t('recording.library.deleteError');
  switch (summary.transcriptReviewState) {
    case 'notTranscribed':
      return t('recording.library.transcriptNotStarted');
    case 'unreviewed':
      return undefined;
    case 'needsReview':
      return t('recording.transcript.review.needsReview');
    case 'reviewed':
      return t('recording.transcript.review.reviewed');
    case 'unavailable':
      return t('recording.library.transcriptStatusUnavailable');
  }
}

function reviewStyle(summary: RecordingLibrarySummary) {
  if (isDeletionStopped(summary.source))
    return [styles.reviewBadge, styles.deletionFailed];
  if (summary.transcriptReviewState === 'reviewed') {
    return [styles.reviewBadge, styles.reviewComplete];
  }
  // A saved machine transcript is neither a pending draft nor a reviewed result.
  if (summary.transcriptReviewState === 'needsReview') {
    return [styles.reviewBadge, styles.reviewNeeds];
  }
  return [styles.reviewBadge, styles.reviewUnavailable];
}

function reviewTextStyle(summary: RecordingLibrarySummary) {
  if (isDeletionStopped(summary.source)) return styles.deletionFailedText;
  if (summary.transcriptReviewState === 'reviewed') {
    return styles.reviewCompleteText;
  }
  if (summary.transcriptReviewState === 'needsReview') {
    return styles.reviewNeedsText;
  }
  return styles.reviewUnavailableText;
}

/** The owning route decides whether to offer audio sharing alongside Delete. */
export default function RecordingLibrarySummaryRow({
  summary,
  disabled,
  materialRow,
  divider,
  onOpen,
  onPlay,
  onDelete,
  onShare: share,
  revealed,
  onRevealedChange,
}: RecordingLibrarySummaryRowProps) {
  const { source } = summary;
  // Its audio stays closed; only a new deletion is offered.
  const stopped = isDeletionStopped(source);
  const onShare = stopped ? undefined : share;
  const accessibleSwipe = useRecordingAccessibleSwipe(
    revealed,
    onRevealedChange,
  );
  const title = source.title ?? t('recording.library.untitled');
  const review = reviewLabel(summary);
  const deleteLabel = t('recording.library.delete');
  // Match the revealed History tile's visual and spoken action name.
  const swipeDeleteLabel = t('ragConversation.history.deleteAction');

  const swipeID = `recording-library-item-${source.id}`;
  const faceID = `recording-row-content-${source.id}`;
  const laneID = `recording-delete-slot-${source.id}`;
  const swipeProps = { disabled, revealed, onRevealedChange, testID: swipeID };
  const content = (
    <RecordingLibraryRowFace
      id={source.id}
      title={title}
      at={source.recordedAt}
      durationMs={summary.durationMs}
      review={review}
      reviewBadge={reviewStyle(summary)}
      reviewText={reviewTextStyle(summary)}
      disabled={disabled}
      onOpen={onOpen}
      onPlay={stopped ? undefined : onPlay}
      hint={stopped ? undefined : t('recording.library.openDetailsHint')}
      // A library that opens recordings in place has nothing to open here.
      opens={!stopped || materialRow}
      accessibilityActions={{
        accessibilityActions: disabled
          ? undefined
          : [
              ...(onShare
                ? [{ name: 'share', label: t('recording.library.share') }]
                : []),
              { name: 'delete', label: deleteLabel },
            ],
        onAccessibilityAction: event => {
          // UIKit cannot programmatically open its swipe lane; keep the
          // existing accessible reveal before either action can be selected.
          if (!disabled && materialRow && Platform.OS === 'ios') {
            if (
              event.nativeEvent.actionName === 'delete' ||
              (onShare && event.nativeEvent.actionName === 'share')
            )
              accessibleSwipe.reveal();
            return;
          }
          if (
            !disabled &&
            (event.nativeEvent.actionName === 'delete' ||
              (onShare && event.nativeEvent.actionName === 'share'))
          )
            onRevealedChange(true);
        },
      }}
    />
  );

  if (materialRow) {
    const deleteTile = {
      label: swipeDeleteLabel,
      onPress: onDelete,
      testID: `recording-delete-${source.id}`,
    };
    const shareTile = onShare && {
      label: t('recording.library.share'),
      hint: t('recording.export.audioHint'),
      onPress: onShare,
      testID: `recording-share-${source.id}`,
    };
    return (
      <MaterialLibrarySwipeRow
        {...swipeProps}
        accessibleFallback={accessibleSwipe.fallback}
        divider={divider}
        faceTestID={faceID}
        tileTestID={laneID}
        actions={materialShareDeleteActions(deleteTile, shareTile)}
      >
        <View style={[styles.summaryActionRow, styles.materialContent]}>
          {content}
        </View>
      </MaterialLibrarySwipeRow>
    );
  }
  // Inline legacy recording review keeps its existing action and grouping.
  return (
    <TrailingSwipeAction
      {...swipeProps}
      renderAction={enabled => (
        <View style={styles.swipeActionSlot} testID={laneID}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={swipeDeleteLabel}
            disabled={!enabled}
            onPress={onDelete}
            style={styles.swipeDelete}
            testID={`recording-delete-${source.id}`}
          >
            <Text style={styles.swipeDeleteText}>{swipeDeleteLabel}</Text>
          </Pressable>
        </View>
      )}
    >
      <View style={[styles.item, styles.summaryActionRow]} testID={faceID}>
        {content}
      </View>
    </TrailingSwipeAction>
  );
}
