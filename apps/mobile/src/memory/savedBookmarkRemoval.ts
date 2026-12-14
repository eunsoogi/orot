import type { SqlDatabase } from '@orot/storage';
import { captureIndependentReadRevision } from '../storage/protectedReadRevision';
import {
  readSavedBookmarkStamps,
  unlinkSavedBookmark,
  type SavedBookmarkKind,
} from '../storage/savedBookmarkIncarnations';

type Ref = { artifactId: string; savedAt: string };
type ReportRef = Ref & {
  reportKind?: Exclude<SavedBookmarkKind, 'daily' | 'conversation_answer'>;
};
export type SavedBookmarkRemoval = (authority: {
  current: () => boolean;
  confirm: () => Promise<boolean>;
}) => Promise<boolean>;

/** Keep removal authority in the mounted list closure, never in a route ID.
 * Metadata requires one unchanged owner/epoch for the complete cohort. */
export async function readSavedBookmarkRemovalCatalog(
  database: SqlDatabase,
  currentOwner: () => boolean,
  listReports: () => Promise<readonly ReportRef[]>,
  listAnswers: () => Promise<readonly Ref[]>,
  selected?: () => boolean,
) {
  const requireOwner = () => {
    if (!currentOwner() || selected?.() === false)
      throw new Error('Saved bookmark catalog owner retired.');
  };
  const read = async () => {
    requireOwner();
    const revision = captureIndependentReadRevision(database);
    const generated = await listReports();
    requireOwner();
    const answers = await listAnswers();
    requireOwner();
    const stamps =
      revision?.current() && currentOwner()
        ? await readSavedBookmarkStamps(database)
        : [];
    requireOwner();
    return {
      generated,
      answers,
      stamps,
      ready: currentOwner() && revision?.current(),
    };
  };
  let catalog = await read();
  // Another route's existing cold Archive preparation may settle across the
  // first list. Reprove both the stock rows and stamps together from a fresh
  // settled owner, read-only; never reuse an earlier row with a later stamp.
  if (
    !catalog.ready &&
    currentOwner() &&
    captureIndependentReadRevision(database)
  )
    catalog = await read();
  const { generated, answers, stamps, ready } = catalog;
  const stampKey = (kind: SavedBookmarkKind, id: string, savedAt: string) =>
    JSON.stringify([kind, id, savedAt]);
  const exactStamps = new Map<string, (typeof stamps)[number]>();
  if (ready) {
    for (const stamp of stamps) {
      const key = stampKey(stamp.kind, stamp.id, stamp.savedAt);
      if (!exactStamps.has(key)) exactStamps.set(key, stamp);
    }
  }
  const offer = (
    kind: SavedBookmarkKind,
    ref: Ref,
  ): SavedBookmarkRemoval | undefined => {
    const stamp =
      ready && exactStamps.get(stampKey(kind, ref.artifactId, ref.savedAt));
    if (!stamp) return undefined;
    return async outer => {
      const current = () => currentOwner() && outer.current();
      if (!current() || !(await outer.confirm()) || !current()) return false;
      // The exact bookmark must still be in its stock protected projection
      // (not hidden, not an unverified historical source) before write admission.
      const visibleRevision = captureIndependentReadRevision(database);
      if (!visibleRevision) return false;
      const stillVisible =
        kind === 'conversation_answer'
          ? (await listAnswers()).some(
              row =>
                row.artifactId === stamp.id && row.savedAt === stamp.savedAt,
            )
          : (await listReports()).some(
              row =>
                (row.reportKind ?? 'daily') === kind &&
                row.artifactId === stamp.id &&
                row.savedAt === stamp.savedAt,
            );
      if (!stillVisible || !current()) return false;
      return unlinkSavedBookmark(database, stamp, {
        current,
        confirm: outer.confirm,
        catalogStillCurrent: visibleRevision.current,
      });
    };
  };
  const result = {
    generated: generated.map(ref => ({
      ...ref,
      unlinkBookmark: offer(ref.reportKind ?? 'daily', ref),
    })),
    answers: answers.map(ref => ({
      ...ref,
      unlinkBookmark: offer('conversation_answer', ref),
    })),
  };
  exactStamps.clear();
  return result;
}
