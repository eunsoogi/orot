import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { readCatalog } from './catalog';
import { stampRecentVisitRows } from './recentVisitStamp';
import {
  recentLegacySummaryRevision,
  verifyRecentLegacySummaryRevision,
} from './recentLegacySummaryRevision';
import {
  bindCatalogRowOwner,
  bindSelectedRecentSummary,
  recentSummaryStamp,
} from './catalogRowOwner';
import type { RecentMaterialReadyLease } from './certifiedRecentMaterialPage';
import type { RecentMaterialRow } from './catalog';
import type { GeneratedReportRow } from './types';

const certificates = new WeakMap<
  object,
  Readonly<{
    lease: RecentMaterialReadyLease;
    row: GeneratedReportRow;
    stamp?: string;
    legacy?: NonNullable<ReturnType<typeof recentLegacySummaryRevision>>;
  }>
>();

/** A row can outlive its producing tab epoch. Only an original positive
 * revision or a verified legacy incarnation can bind a separate tap proof. */
export function bindRecentSummaryTap(
  row: RecentMaterialRow,
  lease: RecentMaterialReadyLease,
) {
  const stamp = recentSummaryStamp(row);
  const legacy =
    row.origin === 'summary' ? recentLegacySummaryRevision(row) : undefined;
  if (
    (row.origin === 'summary' && (stamp || legacy)) ||
    (row.origin === 'visit' && stamp)
  )
    certificates.set(row, { lease, row, stamp, legacy });
}

export function reopenCertifiedRecentSummary<Row extends object>(
  displayed: Row,
  current: () => boolean,
): Promise<Row | undefined> | undefined {
  const certificate = certificates.get(displayed);
  if (!certificate) return;
  // A build without the bridge keeps its original witnessed active-tab path.
  // If a bridge exists, a real failed proof must not fall back to that path.
  const confirm = bindLocalProtectedDataGeneration();
  if (!confirm) return;
  return open(displayed, certificate, current, confirm);
}

async function open<Row extends object>(
  displayed: Row,
  {
    lease,
    row,
    stamp,
    legacy,
  }: NonNullable<ReturnType<typeof certificates.get>>,
  current: () => boolean,
  confirm: NonNullable<ReturnType<typeof bindLocalProtectedDataGeneration>>,
): Promise<Row | undefined> {
  const verify = async (active: () => boolean) => {
    const owns = () => active() && lease.isCurrent();
    if (!owns() || !(await confirm()) || !owns()) return false;
    let matched = false;
    try {
      await lease.database.transaction(async tx => {
        if (!owns()) return;
        const scoped: Pick<typeof tx, 'execute'> = {
          execute(sql, binds) {
            if (!owns()) throw new Error('The report tap owner retired.');
            return tx.execute(sql, binds);
          },
        };
        const [found] = await readCatalog(
          scoped,
          undefined,
          true,
          undefined,
          1,
          { exact: row },
        );
        if (found?.origin === 'visit')
          await stampRecentVisitRows(scoped, [found]);
        matched =
          found?.origin === 'summary' &&
          found.key === row.key &&
          found.id === row.id &&
          found.kind === row.kind &&
          found.createdAt === row.createdAt &&
          !found.unavailable &&
          (legacy
            ? await verifyRecentLegacySummaryRevision(scoped, found, legacy)
            : recentSummaryStamp(found) === stamp);
      });
    } catch {
      return false;
    }
    return matched && owns() && (await confirm()) && owns();
  };
  if (!(await verify(current)) || !current()) return;
  const selected = { ...displayed };
  bindCatalogRowOwner(selected, lease.isCurrent);
  bindSelectedRecentSummary(selected, { database: lease.database, verify });
  return selected;
}
