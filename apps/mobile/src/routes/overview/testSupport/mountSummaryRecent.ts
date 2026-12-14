import { renderHook, waitFor } from '@testing-library/react-native';
import { useRecentSavedMaterial } from '../../useRecentSavedMaterial';
import { subscribeRecentMaterialChanges } from '../../../storage/agentMemoryVisibilityEvents';
import { readProtectedRecentMaterialPage } from '../../../generatedReports/certifiedRecentMaterialPage';
import type { RecentMaterialLoader } from '../../../generatedReports/recentMaterialReader';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
export async function mountSummaryRecent(
  database: Parameters<typeof guardedNativeDatabase>[0],
) {
  const lease = {
    database: guardedNativeDatabase(database),
    isCurrent: () => true,
  };
  const load: RecentMaterialLoader = (before, request) =>
    readProtectedRecentMaterialPage(lease, before, request!);
  const recent = await renderHook(() =>
    useRecentSavedMaterial(
      true,
      undefined,
      load,
      true,
      true,
      undefined,
      subscribeRecentMaterialChanges,
      false,
      undefined,
      undefined,
      true,
    ),
  );
  await waitFor(() => expect(recent.result.current.state).toBe('ready'));
  expect(recent.result.current.rows).toHaveLength(0);
  return recent;
}
