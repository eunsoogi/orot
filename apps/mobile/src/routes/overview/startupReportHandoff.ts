import type { SqlDatabase } from '@orot/storage';
import type { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
import type { OverviewReportSceneReceipt } from '../../generatedReports/overviewReportSceneReceipt';
import type { OverviewNativeSceneIdentity } from '../../navigation/overviewNativeSceneAdmission';
import type { ReadSummary } from './OverviewHealthSummaryResult';

export type StartupReportLease = Readonly<{ id: string; version: number }>;
export type StartupPossibilityStamp = Readonly<{
  artifactId: string;
  createdAt: string;
}>;
export type StartupReportHandoff = ReturnType<
  typeof createStartupReportHandoff
>;

export type StartupPossibility = Awaited<
  ReturnType<typeof readOverviewPossibilitySelection>
>;

type Projection = {
  summary?: ReadSummary | null;
  possibility?: StartupPossibility;
  possibilityStamp?: StartupPossibilityStamp;
};

/** The preview exposes no actions. Only a live widget with the exact opened
 * database and attached lease can take its read. If startup could sample a
 * scene, reject a contradictory sample from the consumer. */
export function createStartupReportHandoff(
  database: SqlDatabase,
  lease: StartupReportLease,
  stamp: OverviewNativeSceneIdentity | undefined,
  current: () => boolean,
  confirm: () => Promise<boolean>,
  projection: Projection,
) {
  const matchesLease = (other: StartupReportLease) =>
    lease.id === other.id && lease.version === other.version;
  return {
    ...projection,
    database,
    matchesLease,
    current,
    matchesSummaryOwner(owner: SqlDatabase, expected: StartupReportLease) {
      return owner === database && matchesLease(expected) && current();
    },
    async admits(
      owner: SqlDatabase,
      expected: StartupReportLease,
      scene: OverviewReportSceneReceipt,
      owns: () => boolean,
    ) {
      return (
        owner === database &&
        matchesLease(expected) &&
        (!stamp || scene.matchesInitial(stamp)) &&
        owns() &&
        current() &&
        (await confirm()) &&
        owns() &&
        current()
      );
    },
  };
}
