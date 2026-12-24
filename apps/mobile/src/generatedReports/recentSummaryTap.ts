import { openGeneratedReportReader } from './readers';
import { renewReportLease } from './retainedReportTap';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import { readCatalog } from './catalog';
import {
  recentLegacySummaryRevision,
  verifyRecentLegacySummaryRevision,
} from './recentLegacySummaryRevision';
import { stampRecentVisitRows, visibleVisitVersion } from './recentVisitStamp';
import {
  recentConversationTapRevision,
  verifyRecentConversationTapRevision,
  type RecentConversationTapRevision,
} from './recentConversationTapRevision';
import {
  bindCatalogRowOwner,
  bindRecentRemovalSelection,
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
    conversationRevision?: RecentConversationTapRevision;
  }>
>();

/** A retained row can outlive its tab epoch. Reopen only from the same DB
 * with the exact per-kind revision captured in its producing snapshot. */
export function bindRecentSummaryTap(
  row: RecentMaterialRow,
  lease: RecentMaterialReadyLease,
) {
  if (row.origin === 'conversation') {
    // Even missing metadata must not fall back to a new ID/time lookup.
    certificates.set(row, {
      lease,
      row,
      conversationRevision: recentConversationTapRevision(row),
    });
    return;
  }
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
  page?: () => { isCurrent(): boolean } | undefined,
): Promise<Row | undefined> | undefined {
  const certificate = certificates.get(displayed);
  if (!certificate) return;
  const conversation = certificate.row.origin === 'conversation';
  if (conversation && !certificate.conversationRevision)
    return Promise.resolve(undefined);
  // Summary and Visit preserve their existing compatibility branch. An
  // attested Conversation tap must never fall back to ID/time-only lookup.
  const confirm = bindLocalProtectedDataGeneration();
  if (!confirm) {
    if (conversation) return Promise.resolve(undefined);
    if (certificate.lease.isCurrent() && page?.()?.isCurrent() !== false)
      return;
    // An older bridge may recheck read-only protection, never authorize a new tap from the old tab witness.
    const bridge = conversationExecutionNative();
    if (!bridge?.bridgeAvailable) return Promise.resolve(undefined);
    return withCurrentLease(async () => {
      try {
        return (
          bridge.currentPhase?.() === 'active' &&
          (await bridge.protectedDataAvailable()) === true
        );
      } catch {
        return false;
      }
    }, false);
  }
  return withCurrentLease(confirm);
  async function withCurrentLease(
    check: () => Promise<boolean>,
    allowRemoval = true,
  ) {
    if (!certificate) return;
    const previous = certificate.lease;
    const lease = previous.isCurrent()
      ? previous
      : page
        ? await renewReportLease(
            previous.database,
            current,
            check,
            openGeneratedReportReader,
          )
        : undefined;
    if (lease)
      return open(
        displayed,
        { ...certificate, lease },
        current,
        check,
        allowRemoval,
      );
  }
}

async function open<Row extends object>(
  displayed: Row,
  {
    lease,
    row,
    stamp,
    legacy,
    conversationRevision,
  }: NonNullable<ReturnType<typeof certificates.get>>,
  current: () => boolean,
  confirm: NonNullable<ReturnType<typeof bindLocalProtectedDataGeneration>>,
  allowRemoval = true,
): Promise<Row | undefined> {
  let removalVersion: string | undefined;
  const verify = async (
    active: () => boolean,
    purpose?: 'offer-removal' | 'display',
  ) => {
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
        if (row.origin === 'conversation') {
          matched =
            conversationRevision !== undefined &&
            (await verifyRecentConversationTapRevision(
              scoped,
              row,
              conversationRevision,
              owns,
            ));
          if (purpose === 'offer-removal' && matched && conversationRevision) {
            const { session, version, generation } = conversationRevision;
            const [candidate] = await readCatalog(
              scoped,
              undefined,
              false,
              undefined,
              1,
              { exact: row, forRemoval: true },
            ).catch(() => []);
            if (
              candidate?.origin === 'conversation' &&
              !candidate.unavailable &&
              candidate.removalVersion ===
                JSON.stringify([session, version, generation])
            )
              removalVersion = candidate.removalVersion;
          }
          return;
        }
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
          found?.origin === row.origin &&
          found.key === row.key &&
          found.id === row.id &&
          found.kind === row.kind &&
          found.createdAt === row.createdAt &&
          !found.unavailable &&
          (legacy
            ? found.origin === 'summary' &&
              (await verifyRecentLegacySummaryRevision(scoped, found, legacy))
            : recentSummaryStamp(found) === stamp);
        if (purpose !== 'offer-removal' || !matched || legacy || !stamp) return;
        // A removal projection is distinct from the feed witness, even if the revision strings match.
        const [removable] = await readCatalog(
          scoped,
          undefined,
          false,
          undefined,
          1,
          {
            exact: row,
            forRemoval: true,
          },
        ).catch(() => []);
        if (
          removable?.origin === row.origin &&
          removable.kind === row.kind &&
          removable.key === row.key &&
          removable.id === row.id &&
          removable.createdAt === row.createdAt &&
          !removable.unavailable &&
          removable.removalVersion &&
          (row.origin === 'visit'
            ? removable.removalVersion === visibleVisitVersion(found!)
            : removable.removalVersion === stamp)
        )
          removalVersion = removable.removalVersion;
      });
    } catch (error) {
      // A failed read on the confirmed display is retryable, not missing.
      if (purpose === 'display' && owns() && (await confirm()) && owns())
        throw error;
      return false;
    }
    return matched && owns() && (await confirm()) && owns();
  };
  const initialPurpose = allowRemoval ? 'offer-removal' : undefined;
  if (!(await verify(current, initialPurpose)) || !current()) return;
  const selected = { ...displayed };
  bindCatalogRowOwner(selected, lease.isCurrent);
  bindSelectedRecentSummary(selected, { database: lease.database, verify });
  if (removalVersion)
    bindRecentRemovalSelection(selected, {
      version: removalVersion,
      confirmNative: confirm,
      // Visit membership is independently versioned by the catalog. Its
      // policy and wipe stamp must also survive through the write transaction.
      visitStamp: row.origin === 'visit' ? stamp : undefined,
    });
  return selected;
}
