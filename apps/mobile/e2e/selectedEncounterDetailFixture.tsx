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

/** Keep both stock routes and their normal selection. Only the scoped
 * readback button is fixture UI. */
export function SelectedEncounterDetailFixture({
  base,
  release,
  sourceCount,
}: {
  base: string;
  release?: () => Promise<void>;
  sourceCount: number;
}) {
  const [navigation] = useState(() =>
    createNavigationController<AppNavigationRoute>('saved-recordings'),
  );
  const [receipt, setReceipt] = useState('');
  const [sequence, setSequence] = useState(0);
  async function readback() {
    const result = await readNativeReviewReport(
      `${base}:${sourceCount}`,
      () => 0,
    );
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
          text: row.value.kind === 'text' ? row.value.text : undefined,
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
      {release ? (
        <AppButton
          title="검증 계속"
          testID="selected-encounter-native-release"
          onPress={release}
        />
      ) : null}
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
