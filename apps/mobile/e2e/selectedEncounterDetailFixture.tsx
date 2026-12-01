import type { TranscriptEvidenceSegment } from '@orot/domain';
import type { RecordRepository } from '@orot/storage';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { readNativeReviewReport } from '../src/encounterReview/nativeDiagnostics';
import { AppButton } from '../src/layout/AppButton';
import { AppText } from '../src/layout/AppText';
import {
  createNavigationController,
  NavigationRouteAdapter,
} from '../src/navigation';
import { appContentLayoutOwner } from '../src/navigation/appContentLayoutPolicy';
import { RecordingSelectionProvider } from '../src/recording/RecordingSelectionContext';
import type { AppNavigationRoute } from '../src/routes/appNavigationRoute';
import { RecordingReviewRoute } from '../src/routes/RecordingReviewRoute';
import { SavedRecordingsRoute } from '../src/routes/SavedRecordingsRoute';

const terminal = '합성약을 논의하고 추적 방문을 계획해요.';

export async function seedSelectedEncounterDetails(
  repository: RecordRepository,
  base: string,
) {
  for (const count of [9, 65]) {
    const sourceId = `${base}:${count}`;
    const time = new Date().toISOString();
    const metadata = {
      effectiveAt: time,
      recordedAt: time,
      ingestedAt: time,
      reviewState: { status: 'unreviewed' as const },
    };
    await repository.put('source_record', {
      ...metadata,
      id: sourceId,
      sourceKind: 'audio_recording',
      recordingDurationMs: 3000,
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
    });
    await repository.transcripts.append(
      Array.from({ length: count }, (_, ordinal): TranscriptEvidenceSegment => {
        const transcriptId = `${sourceId}:segment:${ordinal}`;
        return {
          ...metadata,
          id: transcriptId + ':r1',
          transcriptId,
          recordingSourceId: sourceId,
          segmentOrdinal: ordinal,
          revision: 1,
          text: `합성 전사 ${ordinal + 1}.`,
          language: 'ko',
          recordingDurationMs: 3000,
          audioRange: { startMs: ordinal * 40, endMs: (ordinal + 1) * 40 },
          provenance: { origin: 'derived', sourceRecordIds: [sourceId] },
        };
      }),
    );
    await repository.transcripts.correct(
      `${sourceId}:segment:${count - 1}:r1`,
      terminal,
      new Date().toISOString(),
    );
  }
}

/** Keep both stock routes and their normal selection. Only the scoped
 * readback button is fixture UI. */
export function SelectedEncounterDetailFixture({
  base,
  release,
}: {
  base: string;
  release: () => Promise<void>;
}) {
  const [navigation] = useState(() =>
    createNavigationController<AppNavigationRoute>('saved-recordings'),
  );
  const [receipt, setReceipt] = useState('');
  const [sequence, setSequence] = useState(0);
  async function readback() {
    const result = await readNativeReviewReport(`${base}:65`, () => 0);
    setSequence(value => value + 1);
    if (!result.records || !result.evidence) {
      setReceipt('failed');
      return;
    }
    setReceipt(
      JSON.stringify({
        records: result.records.map(row => ({
          status: row.reviewState.status,
          concept: row.concept,
          sources: row.provenance.sourceRecordIds,
        })),
        spans: result.evidence.map(row => ({
          segment: row.provenance.source?.sourceIdentifier,
          text: 'text' in row ? row.text : null,
          locator: row.locator,
        })),
      }),
    );
  }
  return (
    <RecordingSelectionProvider>
      <AppButton
        title="검증 계속"
        testID="selected-encounter-native-release"
        onPress={release}
      />
      <AppButton
        title="검증 읽기"
        testID="selected-encounter-detail-read"
        onPress={readback}
      />
      <AppText numberOfLines={1} testID="selected-encounter-detail-receipt">
        {sequence}:{receipt}
      </AppText>
      <View style={styles.content}>
        <NavigationRouteAdapter
          controller={navigation}
          contentLayoutOwner={appContentLayoutOwner}
          contentSafeAreaHandledByChild
        >
          {actions =>
            actions.route.name === 'saved-recordings' ? (
              <SavedRecordingsRoute actions={actions} />
            ) : actions.route.name === 'recording-review' ? (
              <RecordingReviewRoute
                onBack={actions.onBack}
                routeKey={actions.route.key}
                routeOwner={actions.ownership}
              />
            ) : null
          }
        </NavigationRouteAdapter>
      </View>
    </RecordingSelectionProvider>
  );
}

const styles = StyleSheet.create({ content: { flex: 1 } });
