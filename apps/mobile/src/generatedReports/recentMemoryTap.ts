import type { SqlExecutor } from '@orot/storage';
import {
  readRecentManualCorrection,
  readRecentManualMemoryStamps,
  verifyRecentManualMemory,
} from './recentManualMemoryTapSource';
import type { RecentMaterialReadyLease } from './certifiedRecentMaterialPage';
import type { RecentMaterialRow } from './catalog';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import {
  readRecentAgentMemoryTapSchema,
  recentAgentMemoryTapCookie,
  recentAgentMemoryTapSequence,
  recentAgentMemoryTapTable,
} from '../storage/recentAgentMemoryTapSchema';
import { bindCatalogRowOwner } from './catalogRowOwner';
import { readSliceExclusions } from './recentMemorySliceExclusions';

type Stamp = { stamp: string; cookie: number; source: 'agent' | 'manual' };
const stamps = new WeakMap<object, Stamp>();
const certificates = new WeakMap<
  object,
  { lease: RecentMaterialReadyLease; id: string } & Stamp
>();
type Confirm = (current: () => boolean) => Promise<boolean>;
const detailProofs = new WeakMap<() => boolean, Confirm>();
const manualCorrections = new WeakMap<
  () => boolean,
  Readonly<{
    authorize(
      tx: SqlExecutor,
      id: string,
      current: () => boolean,
    ): Promise<boolean>;
    capture(
      tx: SqlExecutor,
      id: string,
      current: () => boolean,
    ): Promise<object | undefined>;
    adopt(
      id: string,
      receipt: object | undefined,
      current: () => boolean,
    ): Promise<boolean>;
  }>
>();

export function recentManualMemoryCorrection(owner?: () => boolean) {
  return owner && manualCorrections.get(owner);
}

export async function rememberRecentManualMemoryRows(
  tx: SqlExecutor,
  rows: readonly RecentMaterialRow[],
) {
  for (const { row, stamp, cookie } of await readRecentManualMemoryStamps(
    tx,
    rows,
  ))
    rememberRecentMemoryIncarnation(row, stamp, cookie, 'manual');
}

export function rememberRecentMemoryIncarnation(
  row: object,
  stamp: unknown,
  cookie?: number,
  source: Stamp['source'] = 'agent',
) {
  if (
    cookie !== undefined &&
    typeof stamp === 'string' &&
    /^[1-9][0-9]{0,18}$/u.test(stamp)
  )
    stamps.set(row, { stamp, cookie, source });
}

export function bindRecentAgentMemoryTap(
  row: RecentMaterialRow,
  lease: RecentMaterialReadyLease,
) {
  const stamp = stamps.get(row);
  if (row.origin === 'memory' && stamp)
    certificates.set(row, { lease, id: row.id, ...stamp });
}

export function recentAgentMemoryDetailProof(owner?: () => boolean) {
  return owner && detailProofs.get(owner);
}

export function reopenCertifiedRecentAgentMemory<Row extends object>(
  displayed: Row,
  current: () => boolean,
  select: (
    row: Row,
    reprove: () => Promise<boolean>,
    current: () => boolean,
  ) => void | Promise<void>,
): Promise<void> | undefined {
  const certificate = certificates.get(displayed);
  if (!certificate) return;
  const confirmProtection = bindLocalProtectedDataGeneration();
  // Missing native method keeps the existing active-page path. A native
  // denial resolves undefined and must never retry as an unbound selection.
  if (!confirmProtection) return;
  const { lease, id, stamp, cookie, source } = certificate;
  let manual = { id, stamp, cookie };
  const owner = () => lease.isCurrent();
  const confirm: Confirm = async active => {
    const owns = () => active() && owner();
    if (!owns() || !(await confirmProtection()) || !owns()) return false;
    const revision = captureIndependentReadRevision(lease.database);
    if (!revision) return false;
    const selectedManual = manual;
    let valid = false;
    try {
      await lease.database.transaction(async tx => {
        if (!owns()) return;
        if (source === 'manual') {
          valid = await verifyRecentManualMemory(tx, selectedManual, owns);
          return;
        }
        const schema = await readRecentAgentMemoryTapSchema(tx);
        if (!owns() || recentAgentMemoryTapCookie(schema.rows) !== cookie)
          return;
        const admitted = await tx.execute(
          `SELECT 1 FROM agent_memory_records m JOIN ${recentAgentMemoryTapTable} r ON r.id=m.id JOIN ${recentAgentMemoryTapSequence} s ON s.singleton=1 AND typeof(s.value)='integer' AND s.value>=r.stamp WHERE m.id=? AND CAST(r.stamp AS TEXT)=? AND m.recent_metadata_version=1 AND m.recent_legacy_pending=0`,
          [id, stamp],
        );
        if (!owns() || admitted.rows.length !== 1) return;
        const quarantine = await tx.execute(
          "SELECT 1 FROM sqlite_master WHERE type='table' AND name='memory_parent_quarantine'",
        );
        if (!owns()) return;
        valid =
          (
            await readSliceExclusions(tx, [{ id }], quarantine.rows.length > 0)
          ).get(id) === false;
      });
    } catch {
      return false;
    }
    return (
      valid &&
      owns() &&
      (await confirmProtection()) &&
      owns() &&
      revision.current() &&
      (source !== 'manual' || manual === selectedManual)
    );
  };
  return confirm(current).then(verified => {
    if (!verified || !current() || !owner()) return;
    const selected = { ...displayed };
    bindCatalogRowOwner(selected, owner);
    detailProofs.set(owner, confirm);
    if (source === 'manual') {
      const receipts = new WeakMap<
        object,
        { previous: typeof manual; next: typeof manual }
      >();
      manualCorrections.set(owner, {
        async authorize(tx, selectedId, active) {
          const owns = () => active() && owner();
          const selected = manual;
          if (
            selected.id !== selectedId ||
            !owns() ||
            !(await confirmProtection()) ||
            !owns()
          )
            return false;
          return (
            (await verifyRecentManualMemory(tx, selected, owns)) &&
            owns() &&
            (await confirmProtection()) &&
            owns() &&
            manual === selected
          );
        },
        async capture(tx, nextId, active) {
          const owns = () => active() && owner();
          const previous = manual;
          if (!owns()) return;
          const next = await readRecentManualCorrection(
            tx,
            previous,
            nextId,
            owns,
          );
          if (!next || !owns() || manual !== previous) return;
          const receipt = Object.freeze({});
          receipts.set(receipt, { previous, next });
          return receipt;
        },
        async adopt(nextId, receipt, active) {
          if (!receipt) return false;
          const committed = receipts.get(receipt);
          receipts.delete(receipt);
          const owns = () => active() && owner();
          if (
            !committed ||
            committed.previous !== manual ||
            committed.next.id !== nextId ||
            !owns() ||
            !(await confirmProtection()) ||
            !owns()
          )
            return false;
          const revision = captureIndependentReadRevision(lease.database);
          if (!revision) return false;
          let exact = false;
          try {
            await lease.database.transaction(async tx => {
              exact = await verifyRecentManualMemory(tx, committed.next, owns);
            });
          } catch {
            return false;
          }
          if (
            !exact ||
            !owns() ||
            !(await confirmProtection()) ||
            !owns() ||
            !revision.current() ||
            committed.previous !== manual
          )
            return false;
          manual = committed.next;
          return true;
        },
      });
    }
    return select(selected, () => confirm(current), current);
  });
}
