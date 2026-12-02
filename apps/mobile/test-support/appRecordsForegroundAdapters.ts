import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { runPreviouslyRequestedHealthKit } from '../src/healthkit/autoSync';
import { healthKit } from '../src/healthkit/nativeBridge';
import type { RecentMaterialReadyLease } from '../src/generatedReports/certifiedRecentMaterialPage';
import { conversationExecutionNative } from '../src/ragConversation/conversationExecutionNative';
import type { loadRecentSourceMaterial } from '../src/routes/recentSourceReader';
import { readCommittedRecentSourcePage } from '../src/storage/committedRecentSourcePage';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../src/storage/secureDatabase';

/** The test injects already migrated SQLite through the same repository used
 * by production sync. No permission, checkpoint or native query is fabricated here. */
export const automaticSync = {
  async syncLocalPreviouslyRequestedHealthKit(
    mode: 'automatic' | 'manual' = 'automatic',
  ) {
    return runPreviouslyRequestedHealthKit(
      {
        repository: await openLocalStorage(),
        healthKit,
        now: () => new Date().toISOString(),
      },
      mode,
    );
  },
};

/** Only resolve the async owner in this test adapter; all actual indexed SQL,
 * receipt minting, cancellation and retry stay in the production reader. */
const loadSource: typeof loadRecentSourceMaterial = async (before, options) => {
  const owner = await openLocalAgentMemoryDatabase();
  const settled = options?.settledOwner;
  const register = options?.registerSettled;
  const rows = await readCommittedRecentSourcePage(
    owner,
    before && { id: before.key, createdAt: before.createdAt },
    options?.signal,
    options?.canRetry,
    settled && register
      ? {
          owner: () => settled() && isCurrentLocalAgentMemoryDatabase(owner),
          onSettled: register,
        }
      : undefined,
  );
  return rows.map(row => ({ ...row, key: row.id }));
};
export const recentSource = { loadRecentSourceMaterial: loadSource };

/** The seeded database does not need backfill. The synthetic storage owner
 * still revokes its lease across phase changes; Records does its own reproof. */
function useFixtureMaintenance() {
  const [ready, setReady] = useState<RecentMaterialReadyLease>();
  useEffect(() => {
    let mounted = true;
    let revision = 0;
    const current = () => mounted && AppState.currentState === 'active';
    const update = () => {
      const ticket = ++revision;
      if (!current()) {
        setReady(undefined);
        return;
      }
      openLocalAgentMemoryDatabase().then(database => {
        const owns = () =>
          current() &&
          revision === ticket &&
          isCurrentLocalAgentMemoryDatabase(database);
        if (owns()) setReady({ database, isCurrent: owns });
      });
    };
    const stop = conversationExecutionNative()?.subscribe(event => {
      if (event.kind === 'phase' || event.kind === 'foreground') update();
    });
    update();
    return () => {
      mounted = false;
      stop?.();
    };
  }, []);
  return ready;
}
export const maintenance = {
  useLegacyMemoryMaintenance: useFixtureMaintenance,
};
