import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { AppText as Text } from '../layout/AppText';
import { AppButton } from '../layout/AppButton';
import { AppProgress } from '../layout/AppProgress';
import {
  MaterialLibraryRows,
  MaterialLibraryScreen,
} from '../layout/MaterialLibraryRows';
import { t } from '../i18n';
import { useNavigationGeometry } from '../navigation/NavigationGeometryProvider';
import { useNavigationRegisteredRouteHeading } from '../navigation/NavigationRegisteredRouteHeading';
import { appSpacing } from '../layout/appSpacing';
import { hubSpacing } from '../layout/hubSpacing';
import {
  RecordingLibraryHeading,
  RecordingLibraryPageTitle,
} from './RecordingLibraryHeading';
import RecordingLibrarySummaryRow from './RecordingLibrarySummaryRow';
import type { RecordingLibrarySummary } from './recordingLibraryService';
import type { RecordingSourceRecord } from './recordingTypes';
import { recordingLibraryStyles as styles } from './RecordingLibraryPanel.styles';
import { useNavigationRouteActions } from '../navigation/useNavigationRouteActions';

/** Keeps list feedback and saved-source actions separate from the selected review content. */
export default function RecordingLibraryList({
  recordings,
  loading,
  loadError,
  disabled,
  onOpen,
  onDelete,
  onShare,
  onNewRecording,
  onRetry,
}: {
  readonly recordings: readonly RecordingLibrarySummary[];
  readonly loading: boolean;
  readonly loadError: boolean;
  readonly disabled: boolean;
  readonly onOpen: (id: string, autoPlay?: boolean) => void;
  readonly onShare?: (id: string) => void;
  readonly onDelete: (source: RecordingSourceRecord) => void;
  readonly onNewRecording?: () => void;
  readonly onRetry?: () => void;
}) {
  const [revealedId, setRevealedId] = useState<string | null>(null);
  const currentShare = useRef<((id: string) => void) | null>(null);
  useLayoutEffect(() => {
    // A callback from a retired row cannot export a different or no longer revealed source.
    currentShare.current = id => {
      if (
        disabled ||
        revealedId !== id ||
        !recordings.some(item => item.source.id === id)
      )
        return;
      setRevealedId(null);
      onShare?.(id);
    };
    return () => {
      currentShare.current = null;
    };
  }, [disabled, onShare, recordings, revealedId]);
  useEffect(() => {
    if (
      revealedId !== null &&
      (disabled || !recordings.some(item => item.source.id === revealedId))
    ) {
      setRevealedId(null);
    }
  }, [disabled, recordings, revealedId]);
  const changeReveal = (sourceId: string, revealed: boolean) => {
    setRevealedId(previous => {
      if (revealed) return sourceId;
      return previous === sourceId ? null : previous;
    });
  };
  const runRowAction = (action: () => void) => {
    if (disabled) return;
    setRevealedId(null);
    action();
  };
  const label = t('recording.start');
  const hasDock = useNavigationRouteActions(
    onNewRecording
      ? [
          {
            id: 'new-recording',
            label,
            accessibilityLabel: label,
            testID: 'saved-recordings-new',
            systemImageName: 'mic.fill',
            disabled,
            onPress: onNewRecording,
          },
        ]
      : [],
  );
  const geometry = useNavigationGeometry();
  // Do not move a column-owned title out of its region across a physical seam.
  const split = geometry?.reservedRegions.some(
    region => region.isActive && region.kind === 'division',
  );
  const hosted = useNavigationRegisteredRouteHeading(
    <RecordingLibraryPageTitle />,
    {
      enabled: Boolean(onNewRecording) && hasDock && !split,
      gap: appSpacing.md,
      insets: {
        paddingHorizontal: hubSpacing.horizontal,
        paddingTop: hubSpacing.top,
      },
    },
  );
  const materials = Boolean(onNewRecording || onShare);
  const Lane = onNewRecording ? MaterialLibraryScreen : View;
  const List = materials ? MaterialLibraryRows : View;
  return (
    <Lane
      style={[styles.libraryLane, hosted && styles.hostedLibraryBody]}
      testID="recording-library-lane"
    >
      <RecordingLibraryHeading
        destination={Boolean(onNewRecording)}
        titleHosted={hosted}
        action={hasDock ? undefined : onNewRecording}
        disabled={disabled}
      />
      {loading ? (
        <View>
          <AppProgress accessibilityElementsHidden />
          <Text accessibilityLiveRegion="polite">
            {t('recording.library.loading')}
          </Text>
        </View>
      ) : null}
      {!loading && loadError ? (
        <View>
          <Text accessibilityRole="alert" style={styles.error}>
            {t('recording.library.loadError')}
          </Text>
          {onRetry ? (
            <AppButton
              disabled={disabled}
              onPress={onRetry}
              testID="recording-library-retry"
              title={t('appointments.retry')}
              variant="secondary"
            />
          ) : null}
        </View>
      ) : null}
      {!loading && !loadError && recordings.length === 0 ? (
        <Text style={styles.copy} testID="recording-library-empty">
          {t('recording.library.empty')}
        </Text>
      ) : null}
      {recordings.length > 0 ? (
        <List
          {...(materials ? { rowOwnedPaint: true } : {})}
          style={materials ? undefined : styles.list}
          testID="recording-library-list"
        >
          {recordings.map((summary, index) => (
            <RecordingLibrarySummaryRow
              key={summary.source.id}
              summary={summary}
              materialRow={materials}
              divider={index + 1 < recordings.length}
              disabled={disabled}
              onOpen={() => runRowAction(() => onOpen(summary.source.id))}
              onPlay={() => runRowAction(() => onOpen(summary.source.id, true))}
              revealed={revealedId === summary.source.id}
              onRevealedChange={revealed =>
                changeReveal(summary.source.id, revealed)
              }
              onShare={
                onShare
                  ? () => currentShare.current?.(summary.source.id)
                  : undefined
              }
              onDelete={() => runRowAction(() => onDelete(summary.source))}
            />
          ))}
        </List>
      ) : null}
    </Lane>
  );
}
