import { markColdOverview } from './coldOverviewTrace';
import type {
  StartupOverviewCommittedGroup,
  StartupOverviewFrame,
  StartupOverviewGroup,
} from './startupOverviewSettlement';

type Entry<T> = { value: T };

/** Coalesce sibling layout effects from one render before accepting a frame.
 * A cleanup from a replaced leaf cannot withdraw its replacement's receipt. */
export function collectStartupOverviewReceipts(
  commit: (frame: StartupOverviewFrame) => void,
) {
  let retired = false;
  let queued = false;
  let frozen = false;
  let publishedSelection: StartupOverviewFrame['selection'] | undefined;
  const selectionListeners = new Set<() => void>();
  let selected: Entry<StartupOverviewFrame['selection']> | undefined;
  const groups = new Map<
    StartupOverviewGroup,
    Entry<StartupOverviewCommittedGroup | undefined>
  >();
  const flush = () => {
    if (retired || queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      if (retired) return;
      const next = frozen ? publishedSelection : selected?.value;
      if (publishedSelection !== next) {
        publishedSelection = next;
        selectionListeners.forEach(listener => listener());
      }
      if (!selected) return;
      const values: StartupOverviewFrame['groups'] = {};
      for (const [key, entry] of groups)
        if (entry.value) values[key] = entry.value;
      commit({ selection: selected.value, groups: values });
    });
  };
  return {
    flush,
    freezeSelection() {
      frozen = true;
    },
    currentSelection: () => publishedSelection,
    subscribeSelection(listener: () => void) {
      selectionListeners.add(listener);
      return () => {
        selectionListeners.delete(listener);
      };
    },
    selection(value: StartupOverviewFrame['selection']) {
      const entry = (selected = { value });
      flush();
      return () => {
        if (selected === entry) selected = undefined;
        flush();
      };
    },
    record(
      group: StartupOverviewGroup,
      value?: StartupOverviewCommittedGroup,
      traceAttempt?: number,
    ) {
      const entry = { value };
      groups.set(group, entry);
      if (
        value &&
        group !== 'dailySummary' &&
        (group !== 'ordinary' || traceAttempt !== undefined)
      )
        markColdOverview(
          group === 'savedVisitQuestions' ? 'visitQuestions' : group,
          'commit',
          value,
          traceAttempt,
        );
      flush();
      return () => {
        if (groups.get(group) === entry) groups.delete(group);
        flush();
      };
    },
    retire() {
      retired = true;
      selected = undefined;
      groups.clear();
      selectionListeners.clear();
    },
  };
}
