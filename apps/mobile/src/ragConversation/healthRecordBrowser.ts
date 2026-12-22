import { localQueryTimestampKey, type SqlDatabase } from '@orot/storage';
import { deviceTimeZone } from '../i18n/civilTime';
import { loadRecentSourceStorage } from '../routes/recentSourceStorage';
import { readCommittedScreen } from '../storage/committedScreenRead';
import { currentRecordingProtection } from './conversationRecordingPickerPage';
import {
  firstHealthRecordPage,
  readHealthRecordPage,
  type HealthRecordEntry,
  type HealthRecordPagePosition,
  type SelectableHealthRecordCategory,
} from './healthRecordPage';
import {
  applyHealthRecordRange,
  type AppliedHealthRecordRange,
  type HealthRecordRange,
} from './healthRecordRange';
import { maximumSelectedHealthRecords } from './pinHealthRecords';

export type HealthRecordCategoryChoice = SelectableHealthRecordCategory | 'all';
export interface HealthRecordBrowserState {
  readonly category: HealthRecordCategoryChoice;
  readonly range: HealthRecordRange;
  /** Undefined while the chosen dates are not a valid range. */
  readonly applied?: AppliedHealthRecordRange;
  readonly entries: readonly HealthRecordEntry[];
  readonly status: 'loading' | 'ready' | 'failed';
  readonly more: boolean;
  readonly checked: ReadonlyMap<string, HealthRecordEntry>;
  readonly notice?: 'limit' | 'changed' | 'unavailable';
}

export const healthRecordKey = ({ kind, record }: HealthRecordEntry) =>
  kind + ':' + record.id;

type Owner = {
  readonly database: SqlDatabase;
  readonly current: () => boolean;
};

/** Opens the protected database only while the picker may start a new read. */
async function openOwner(current: () => boolean): Promise<Owner | undefined> {
  if (!current() || !(await currentRecordingProtection()) || !current()) return;
  const storage = await loadRecentSourceStorage();
  const database = await storage.openLocalAgentMemoryDatabase();
  return {
    database,
    current: () => storage.isCurrentLocalAgentMemoryDatabase(database),
  };
}

/** Owns one open picker: its filter, bounded pages and ticked rows. A read that
 * began under an earlier filter, or before a pause, can never publish. */
export function createHealthRecordBrowser(
  publish: (state: HealthRecordBrowserState) => void,
  current: () => boolean,
) {
  const apply = (range: HealthRecordRange) =>
    applyHealthRecordRange(range, new Date(), deviceTimeZone());
  let state: HealthRecordBrowserState = {
    category: 'all',
    range: { kind: 'week' },
    applied: apply({ kind: 'week' }),
    entries: [],
    status: 'ready',
    more: true,
    checked: new Map(),
  };
  let position: HealthRecordPagePosition | null = null;
  let generation = 0;
  let owner: Owner | undefined;
  const set = (change: Partial<HealthRecordBrowserState>) => {
    state = { ...state, ...change };
    publish(state);
  };

  async function load() {
    if (state.status === 'loading' || !state.applied || !state.more) return;
    const request = ++generation;
    const live = () => request === generation && current();
    const from =
      position ?? firstHealthRecordPage(state.category, state.applied);
    set({ status: 'loading' });
    try {
      const opened = await openOwner(live);
      if (!opened || !live()) throw new Error('Health records are locked.');
      const page = await readCommittedScreen(opened.database, database =>
        readHealthRecordPage(database, from),
      );
      const available = await currentRecordingProtection();
      if (request !== generation) return;
      if (!available || !opened.current() || !current())
        throw new Error('Health records are locked.');
      owner = opened;
      position = page.next;
      set({
        entries: [...state.entries, ...page.entries],
        status: 'ready',
        more: page.next !== null,
      });
    } catch {
      // Rows already on screen stay; only the new page is refused.
      if (request === generation) set({ status: 'failed' });
    }
  }

  const reload = (change: Partial<HealthRecordBrowserState> = {}) => {
    if (!(change.applied ?? state.applied)) return set(change);
    generation++;
    position = null;
    set({ entries: [], status: 'ready', more: true, ...change });
    return load();
  };

  return {
    state: () => state,
    owner: () => owner,
    load,
    reload,
    chooseCategory(category: HealthRecordCategoryChoice) {
      if (category !== state.category)
        return reload({ category, notice: undefined });
    },
    chooseRange(range: HealthRecordRange) {
      const applied = apply(range);
      if (!applied) {
        generation++;
        position = null;
        set({
          range,
          applied,
          entries: [],
          status: 'ready',
          more: false,
          notice: undefined,
        });
        return;
      }
      // A ticked row outside the visible dates must not travel unnoticed.
      const from =
        applied.fromInclusive && localQueryTimestampKey(applied.fromInclusive);
      const to = localQueryTimestampKey(applied.toInclusive);
      const checked = new Map(
        [...state.checked].filter(([, { record }]) => {
          const at = localQueryTimestampKey(record.effectiveAt);
          return at <= to && (!from || at >= from);
        }),
      );
      return reload({ range, applied, checked, notice: undefined });
    },
    toggle(entries: readonly HealthRecordEntry[]) {
      const checked = new Map(state.checked);
      const clear = entries.every(entry => checked.has(healthRecordKey(entry)));
      for (const entry of entries)
        if (clear) checked.delete(healthRecordKey(entry));
        else checked.set(healthRecordKey(entry), entry);
      if (checked.size > maximumSelectedHealthRecords)
        return set({ notice: 'limit' });
      set({ checked, notice: undefined });
    },
    clearChecked: () => set({ checked: new Map(), notice: undefined }),
    /** Stops the running read but keeps everything already on screen. */
    suspend() {
      if (state.status !== 'loading') return;
      generation++;
      set({ status: 'ready' });
    },
    /** Drops deleted rows; without exact IDs the list is read again. */
    removed(ids?: ReadonlySet<string>) {
      const kept = ({ record }: HealthRecordEntry) =>
        !ids?.has(record.id) &&
        !record.provenance.sourceRecordIds.some(id => ids?.has(id));
      const checked = new Map(
        [...state.checked].filter(([, entry]) => kept(entry)),
      );
      if (!ids) return reload();
      const loading = state.status === 'loading';
      position &&= {
        ...position,
        sources: position.sources.map(source => ({
          ...source,
          buffered: source.buffered.filter(kept),
        })),
      };
      set({ checked, entries: state.entries.filter(kept) });
      // The running page may have been read before the deletion committed.
      if (loading) {
        generation++;
        set({ status: 'ready' });
        return load();
      }
    },
    /** The chosen rows could not be bound. Edited rows are read again; after a
     * lock everything on screen stays and the person can simply try again. */
    refused(changed: boolean) {
      if (changed) return reload({ checked: new Map(), notice: 'changed' });
      set({ notice: 'unavailable' });
    },
    dispose() {
      generation++;
    },
  };
}
export type HealthRecordBrowser = ReturnType<typeof createHealthRecordBrowser>;
