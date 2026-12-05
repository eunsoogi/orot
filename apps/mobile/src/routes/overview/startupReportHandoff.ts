import type { SqlDatabase } from '@orot/storage';
import type { readOverviewPossibilitySelection } from './readOverviewPossibilitySelection';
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
  /** The artifact the preview showed, own or a predecessor's. */
  possibilityArtifactId?: string;
};

/** The preview exposes no actions. Only a live widget with the exact opened
 * database and attached lease can take its already-read result. */
export function createStartupReportHandoff(
  database: SqlDatabase,
  lease: StartupReportLease,
  current: () => boolean,
  projection: Projection,
) {
  const matchesLease = (other: StartupReportLease) =>
    lease.id === other.id && lease.version === other.version;
  return {
    ...projection,
    database,
    matchesLease,
    current,
    matchesOwner(owner: SqlDatabase, expected: StartupReportLease) {
      return owner === database && matchesLease(expected) && current();
    },
  };
}
