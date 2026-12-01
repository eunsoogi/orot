import { Platform, Pressable, View } from 'react-native';
import { GlassIconButton } from '../layout/GlassIconButton';
import { AppSymbol } from '../layout/AppSymbol';
import { appColors } from '../layout/appColors';
import { MaterialLibrarySwipeRow } from '../layout/MaterialLibrarySwipeRow';
import { AppText as Text } from '../layout/AppText';
import { t } from '../i18n';
import { TrailingSwipeAction } from '../layout/TrailingSwipeAction';
import type { SwipeActionIconTile } from '../layout/SwipeActionIconTiles';
import { formatRecordedAt } from './formatRecordedAt';
import { formatRecordingDuration } from './recordingTypes';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';
import type { RecordingLibrarySummary } from './recordingLibraryService';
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
  if (summary.transcriptReviewState === 'reviewed') {
    return styles.reviewCompleteText;
  }
  if (summary.transcriptReviewState === 'needsReview') {
    return styles.reviewNeedsText;
  }
  return styles.reviewUnavailableText;
}

/** Keeps metadata with the row while offering separate open, play, and delete actions. */
export default function RecordingLibrarySummaryRow({
  summary,
  disabled,
  materialRow,
  divider,
  onOpen,
  onPlay,
  onDelete,
  onShare,
  revealed,
  onRevealedChange,
}: RecordingLibrarySummaryRowProps) {
  const { source } = summary;
  const accessibleSwipe = useRecordingAccessibleSwipe(
    revealed,
    onRevealedChange,
  );
  const title = source.title ?? t('recording.library.untitled');
  const recordedAt = formatRecordedAt(source.recordedAt);
  const duration =
    summary.durationMs === null
      ? t('recording.library.durationUnavailable')
      : formatRecordingDuration(summary.durationMs);
  const review = reviewLabel(summary);
  const deleteLabel = t('recording.library.delete');
  // Match the revealed History tile's visual and spoken action name.
  const swipeDeleteLabel = t('ragConversation.history.deleteAction');

  const swipeID = `recording-library-item-${source.id}`;
  const faceID = `recording-row-content-${source.id}`;
  const laneID = `recording-delete-slot-${source.id}`;
  const swipeProps = { disabled, revealed, onRevealedChange, testID: swipeID };
  const content = (
    <>
      <GlassIconButton
        accessibilityRole="button"
        accessibilityLabel={t('recording.library.playAudio')}
        accessibilityHint={t('recording.library.playAudioHint')}
        accessibilityState={{ disabled }}
        disabled={disabled}
        onPress={onPlay}
        style={styles.listPlaybackButton}
        testID={`recording-playback-list-button-${source.id}`}
        symbolName="play.fill"
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[title, recordedAt, duration, review]
          .filter(Boolean)
          .join(', ')}
        accessibilityHint={t('recording.library.openDetailsHint')}
        accessibilityState={{ disabled }}
        accessibilityActions={
          disabled
            ? undefined
            : [
                ...(onShare
                  ? [{ name: 'share', label: t('recording.library.share') }]
                  : []),
                { name: 'delete', label: deleteLabel },
              ]
        }
        onAccessibilityAction={event => {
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
        }}
        disabled={disabled}
        onPress={onOpen}
        style={styles.summaryAction}
        testID={`recording-details-${source.id}`}
      >
        <View style={styles.summaryText}>
          <Text style={styles.summaryTitle}>{title}</Text>
          <Text style={styles.copy} testID={`recording-row-date-${source.id}`}>
            {recordedAt}
          </Text>
          <Text
            style={styles.copy}
            testID={`recording-row-duration-${source.id}`}
          >
            {duration}
          </Text>
          {review ? (
            <View style={reviewStyle(summary)}>
              <Text style={reviewTextStyle(summary)}>{review}</Text>
            </View>
          ) : null}
        </View>
        <View testID={`recording-row-chevron-${source.id}`} accessible={false}>
          <AppSymbol
            name="chevron.right"
            size={16}
            color={appColors.secondary}
          />
        </View>
      </Pressable>
    </>
  );

  if (materialRow) {
    const deleteTile: SwipeActionIconTile = {
      label: swipeDeleteLabel,
      caption: swipeDeleteLabel,
      symbol: 'trash',
      tone: 'destructive',
      onPress: onDelete,
      testID: `recording-delete-${source.id}`,
    };
    return (
      <MaterialLibrarySwipeRow
        {...swipeProps}
        accessibleFallback={accessibleSwipe.fallback}
        divider={divider}
        faceTestID={faceID}
        tileTestID={laneID}
        actions={
          onShare
            ? [
                {
                  label: t('recording.library.share'),
                  caption: t('recording.library.share'),
                  hint: t('recording.export.audioHint'),
                  symbol: 'square.and.arrow.up',
                  tone: 'primary',
                  onPress: onShare,
                  testID: `recording-share-${source.id}`,
                },
                deleteTile,
              ]
            : [deleteTile]
        }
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
