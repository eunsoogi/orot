import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { AppState, Text } from 'react-native';
import { createRecordRepository } from '@orot/storage';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { completeCanonicalLocalStorageSetup } from '../../storage/canonicalLocalStorageSetup';
import { setupConversationArtifactSchema } from '../../storage/conversationArtifactSchema';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { commitHealthKitChanges } from '../../healthkit/commitHealthKitChanges';
import { readProtectedOrdinaryCatalog } from '../../generatedReports/catalog';
import { useRecentSavedMaterial } from '../useRecentSavedMaterial';
import type { LoadRecentPage } from '../recentSavedMaterialPageTypes';
import type { RecentMaterialRow } from '../../generatedReports/catalog';

function SavedMaterialProbe({
  load,
}: {
  load: LoadRecentPage<RecentMaterialRow>;
}) {
  const { rows } = useRecentSavedMaterial(true, undefined, load);
  return <Text testID="recent-keys">{rows.map(r => r.key).join(',')}</Text>;
}

test('unrelated HealthKit row deletion neither reloads nor removes rows, while dependent deletion updates the list', async () => {
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  const owner = openInterleavableRecentSourceDatabase();
  const database = guardedNativeDatabase(owner.database);
  const repo = createRecordRepository(database);
  try {
    await prepareBorrowedDatabase(database);
    await completeCanonicalLocalStorageSetup(database, repo, () => true);
    await database.transaction(setupConversationArtifactSchema);

    const ts1 = '2026-11-22T10:00:00.000Z';
    const ts2 = '2026-11-22T09:00:00.000Z';
    await repo.transaction(async (writer, tx) => {
      await writer.put('health_observation', {
        ...reportObservation,
        id: 'obs-unrelated',
        effectiveAt: ts1,
        recordedAt: ts1,
        ingestedAt: ts1,
      });
      await writer.put('health_observation', {
        ...reportObservation,
        id: 'obs-cited',
        effectiveAt: ts1,
        recordedAt: ts1,
        ingestedAt: ts1,
      });
      await tx!.execute(
        "INSERT INTO conversation_artifact_sessions (id, generation, hidden, version) VALUES ('s1', 0, 0, 1)",
      );
      await tx!.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          'conv-cited',
          's1',
          ts1,
          JSON.stringify({
            id: 'conv-cited',
            sessionId: 's1',
            status: 'complete',
            entryIntent: 'possibilities',
            createdAt: ts1,
          }),
        ],
      );
      await tx!.execute(
        "INSERT INTO conversation_artifact_sources (artifact_id, record_kind, record_id) VALUES ('conv-cited', 'health_observation', 'obs-cited')",
      );
      await tx!.execute(
        'INSERT INTO symptom_summary_runs (id, created_at, model_name, result_json) VALUES (?, ?, ?, ?)',
        [
          'sum-keep',
          ts2,
          'fixture',
          JSON.stringify({
            id: 'sum-keep',
            createdAt: ts2,
            providerId: 'fixture',
            modelId: 'fixture',
            sources: [],
            analysis: { hypotheses: [] },
          }),
        ],
      );
    });

    const load = jest.fn<
      ReturnType<LoadRecentPage<RecentMaterialRow>>,
      Parameters<LoadRecentPage<RecentMaterialRow>>
    >(async before => {
      let rows: readonly RecentMaterialRow[] = [];
      await database.transaction(async tx => {
        rows = await readProtectedOrdinaryCatalog(tx, before, undefined, 20);
      });
      return rows;
    });

    const view = await render(<SavedMaterialProbe load={load} />);
    await waitFor(() =>
      expect(view.getByTestId('recent-keys').props.children).toBe(
        'conversation:conv-cited,summary:sum-keep',
      ),
    );
    expect(load).toHaveBeenCalledTimes(1);

    // AC 5: deleting an unrelated health row neither reloads nor removes any row.
    await act(async () => {
      await commitHealthKitChanges(repo, async writer => {
        await writer.delete('health_observation', 'obs-unrelated');
        return 1;
      });
    });
    expect(load).toHaveBeenCalledTimes(1);
    expect(view.getByTestId('recent-keys').props.children).toBe(
      'conversation:conv-cited,summary:sum-keep',
    );

    // AC 6: deleting a health row that a listed item depends on updates the list.
    await act(async () => {
      await commitHealthKitChanges(repo, async writer => {
        await writer.delete('health_observation', 'obs-cited');
        return 1;
      });
    });
    await waitFor(() =>
      expect(view.getByTestId('recent-keys').props.children).toBe(
        'summary:sum-keep',
      ),
    );
    expect(load).toHaveBeenCalledTimes(2);
  } finally {
    await cleanup();
    AppState.currentState = previousState;
    owner.close();
  }
});
