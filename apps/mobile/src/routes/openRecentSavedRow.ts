import type { RecentPageWitness } from './recentSavedMaterialPageTypes';

export type RecentRowSelection<Row> = (
  value: Row,
  revalidate: () => Promise<boolean>,
  current: () => boolean,
) => void | Promise<void>;

/** A delayed open re-checks only the row's own source revision; no app-side
 * protection witness is asked before an explicit open. */
export async function openRecentSavedRow<Row>(
  row: Row,
  select: RecentRowSelection<Row>,
  current: () => boolean,
  getWitness: () => RecentPageWitness | undefined,
  refuse: () => void,
) {
  const revalidate = async () => {
    if (!current()) return false;
    const witness = getWitness();
    if (!witness) return true;
    let owned = false;
    try {
      owned = witness.isCurrent() && (await witness.verify());
    } catch {
      // Fail closed if the source's exact revision cannot be revalidated.
    }
    if (!current()) return false;
    if (!owned || !witness.isCurrent()) {
      refuse();
      return false;
    }
    return true;
  };
  if ((await revalidate()) && current()) await select(row, revalidate, current);
}
