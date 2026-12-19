import {
  shutdownHasTakenEffect,
  type ModelShutdownDates,
} from '../providers/openAiResponses/openAiModelLifecycle';

export type VoiceCatalogDates = {
  ids: string[];
  shutdownDates?: ModelShutdownDates;
};
export type VoiceCatalogSettlement = {
  readonly denied: boolean;
  /** Only previously admitted rows may survive a cross-feature refresh. */
  retains(id: string): boolean;
};
type Row = { readonly token: symbol; readonly shutdown?: string };

function activeRows(
  catalog: VoiceCatalogDates,
  before?: ReadonlyMap<string, Row>,
) {
  const dates = new Map(catalog.shutdownDates);
  const result = new Map<string, Row>();
  for (const id of catalog.ids) {
    const shutdown = dates.get(id);
    if (shutdownHasTakenEffect(shutdown)) continue;
    const previous = before?.get(id);
    result.set(id, {
      token:
        previous && !shutdownHasTakenEffect(previous.shutdown)
          ? previous.token
          : Symbol(),
      shutdown,
    });
  }
  return result;
}

/** A row retains its own receipt only through uninterrupted admission. The
 * display cache can bootstrap the first snapshot, never restore a retired row. */
export function createVoiceCatalogMembership(revision: () => number) {
  let generation = 0;
  let latest:
    { readonly owner: number; readonly rows: Map<string, Row> } | undefined;
  const row = (owner: number, original: Row | undefined, id: string) => {
    const current = latest?.owner === owner ? latest.rows.get(id) : undefined;
    return owner === revision() &&
      original !== undefined &&
      current?.token === original.token &&
      !shutdownHasTakenEffect(current.shutdown)
      ? current
      : undefined;
  };
  return {
    stamp: () => generation,
    accept(owner: number, catalog: VoiceCatalogDates, denied: boolean) {
      const before = latest?.owner === owner ? latest.rows : undefined;
      const rows = activeRows(catalog, before);
      generation += 1;
      latest = { owner, rows };
      // An earlier cutoff also makes the previous persisted row unsafe to reuse.
      const retiresPrior =
        denied ||
        !before ||
        [...before].some(([id, old]) => {
          const current = rows.get(id);
          return (
            !current ||
            (current.shutdown !== undefined &&
              (old.shutdown === undefined || current.shutdown < old.shutdown))
          );
        });
      const settlement: VoiceCatalogSettlement = {
        denied,
        retains: id => row(owner, before?.get(id), id) !== undefined,
      };
      return { settlement, retiresPrior };
    },
    proof(owner: number, catalog: VoiceCatalogDates, stamp?: number) {
      if (owner !== revision() || (stamp !== undefined && stamp !== generation))
        return;
      if (stamp !== undefined && latest?.owner !== owner)
        latest = { owner, rows: activeRows(catalog) };
      const issued = stamp === undefined ? activeRows(catalog) : latest?.rows;
      if (!issued) return;
      const current = (id: string) => {
        const original = issued.get(id);
        return stamp === undefined
          ? owner === revision() &&
            original !== undefined &&
            !shutdownHasTakenEffect(original.shutdown)
            ? original
            : undefined
          : row(owner, original, id);
      };
      return {
        ids: catalog.ids.filter(id => current(id) !== undefined),
        isCurrent: (id: string) => current(id) !== undefined,
        /** Older fixtures omit this field; production always reads the latest proven date. */
        shutdownDate: (id: string) => current(id)?.shutdown,
      };
    },
  };
}
