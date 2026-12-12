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

type Stamp = { stamp: string; cookie: number };
const stamps = new WeakMap<object, Stamp>();
const certificates = new WeakMap<
  object,
  { lease: RecentMaterialReadyLease; id: string } & Stamp
>();
type Confirm = (current: () => boolean) => Promise<boolean>;
const detailProofs = new WeakMap<() => boolean, Confirm>();

export function rememberRecentMemoryIncarnation(
  row: object,
  stamp: unknown,
  cookie?: number,
) {
  if (
    cookie !== undefined &&
    typeof stamp === 'string' &&
    /^[1-9][0-9]{0,18}$/u.test(stamp)
  )
    stamps.set(row, { stamp, cookie });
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
  const { lease, id, stamp, cookie } = certificate;
  const owner = () => lease.isCurrent();
  const confirm: Confirm = async active => {
    const owns = () => active() && owner();
    if (!owns() || !(await confirmProtection()) || !owns()) return false;
    const revision = captureIndependentReadRevision(lease.database);
    if (!revision) return false;
    let valid = false;
    try {
      await lease.database.transaction(async tx => {
        if (!owns()) return;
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
      revision.current()
    );
  };
  return confirm(current).then(verified => {
    if (!verified || !current() || !owner()) return;
    const selected = { ...displayed };
    bindCatalogRowOwner(selected, owner);
    detailProofs.set(owner, confirm);
    return select(selected, () => confirm(current), current);
  });
}
