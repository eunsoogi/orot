import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react';
import { createConversationListeners } from '../../ragConversation/conversationListeners';
import { AccessibilityInfo } from 'react-native';
import type { DailyReportIdentity } from '@orot/domain';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { t } from '../../i18n';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
import { subscribeDailyRecordChanges } from './subscribeDailyRecordChanges';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import { type OverviewDailyReportState } from './readOverviewDailyReport';

/** The records of the day as far as they are known. `dropped` means that the
 * card moved on before the answer, so that read can no longer answer a press. */
export type DailyRecordAnswer = DailyRecordPresence | 'dropped' | undefined;

type Refusal = { saved: string | undefined; times: number };
export function createDailyRefusal() {
  const changes = createConversationListeners();
  let value: Refusal = { saved: undefined, times: 0 };
  return {
    subscribe: changes.subscribe,
    read: () => value,
    write(next: Refusal) {
      value = next;
      changes.emit();
    },
  };
}
export type DailyRefusalRead = {
  readonly owner: object;
  readonly identity: DailyReportIdentity;
  readonly check: NonNullable<AiFeatureServices['overviewDailyEligibility']>;
  readonly current: () => boolean;
};

function sameRefusalRead(a?: DailyRefusalRead, b?: DailyRefusalRead) {
  return (
    a?.owner === b?.owner &&
    a?.check === b?.check &&
    a?.identity.key === b?.identity.key
  );
}

/** Decide a press only after the records of the day are known: an analysis of
 * a day without records never starts. An answer that could not be established
 * holds nothing back. The wait shows nothing, a second press joins it, and a
 * screen departure retires only this read. A caller that owns an accepted action
 * can resume it with a fresh read. `refused` counts the
 * presses that a day without records refused for the saved summary `saved`; it
 * is zero again once an analysis starts, another summary is shown or a
 * committed change confirms that this exact day now has records. */
export function useDailyAnalysisPress(
  ask: () => DailyRecordAnswer | Promise<DailyRecordAnswer>,
  saved: string | undefined,
  read?: DailyRefusalRead,
  shared?: ReturnType<typeof createDailyRefusal>,
) {
  const local = useRef<ReturnType<typeof createDailyRefusal> | undefined>(
    undefined,
  );
  const owner = shared ?? (local.current ??= createDailyRefusal());
  const refusal = useSyncExternalStore(owner.subscribe, owner.read);
  const updateRefusal = useCallback(
    (next: Refusal) => owner.write(next),
    [owner],
  );
  const live = useRef({ saved, read });
  live.current = { saved, read };
  const recordVersion = useRef(0);
  const refreshNotice = useRef<(() => void) | undefined>(undefined);

  useEffect(() => {
    let stopRead: (() => void) | undefined;
    const ownsRefusal = () =>
      Boolean(saved) &&
      live.current.saved === saved &&
      owner.read().saved === saved &&
      owner.read().times > 0;
    const refresh = () => {
      const subject = live.current.read;
      const expected = owner.read();
      if (!ownsRefusal() || !subject?.current()) return;
      const current = () =>
        ownsRefusal() &&
        owner.read() === expected &&
        sameRefusalRead(subject, live.current.read) &&
        subject.current();
      stopRead?.();
      // Only a committed record change can start this read. A lifecycle edge
      // can resume unfinished work, but never starts a new passive eligibility
      // check or changes a settled report. An uncertain answer keeps the text.
      stopRead = pendingPresentationRead(
        async signal => {
          if (!current()) return;
          const records = await subject.check(subject.identity, signal);
          if (!signal.aborted && current() && records === 'today')
            updateRefusal({ saved, times: 0 });
        },
        () => {},
        true,
      );
    };
    refreshNotice.current = refresh;
    const changed = () => {
      recordVersion.current++;
      refresh();
    };
    const unsubscribe = subscribeDailyRecordChanges(changed, changed);
    return () => {
      refreshNotice.current = undefined;
      unsubscribe();
      stopRead?.();
    };
  }, [saved, read?.owner, read?.check, updateRefusal, owner]);
  const waiting = useRef<{ readonly alive: () => boolean } | undefined>(
    undefined,
  );
  useEffect(
    () => () => {
      waiting.current = undefined;
    },
    [],
  );
  const press = (
    alive: () => boolean,
    start: (readCurrent: () => boolean) => void,
    withhold?: () => void,
    dropped?: () => void,
  ) => {
    if (waiting.current?.alive()) return;
    const version = recordVersion.current;
    const readOwner = live.current.read;
    const decide = (records: DailyRecordAnswer) => {
      // A held press cannot clear a newer owner's notice, answer a refused
      // press, or start an analysis for a different admitted saved report.
      if (
        saved &&
        readOwner &&
        (live.current.saved !== saved ||
          !sameRefusalRead(readOwner, live.current.read) ||
          !readOwner.current())
      )
        return dropped?.();
      if (records === 'none' || records === 'other-day') {
        const last = owner.read();
        updateRefusal({
          saved,
          times: last.saved === saved ? last.times + 1 : 1,
        });
        // The press is the announcement owner. Remounting the visible text
        // (for example on a tab return) is not another refusal.
        if (saved)
          AccessibilityInfo.announceForAccessibility(t('dailyReport.empty'));
        if (version !== recordVersion.current) refreshNotice.current?.();
        withhold?.();
      } else if (records !== 'dropped') {
        updateRefusal({ saved, times: 0 });
        start(
          () =>
            version === recordVersion.current &&
            live.current.saved === saved &&
            sameRefusalRead(readOwner, live.current.read) &&
            readOwner?.current() !== false,
        );
      } else dropped?.();
    };
    const answer = ask();
    if (!(answer instanceof Promise)) {
      waiting.current = undefined;
      decide(answer);
      return;
    }
    const pending = { alive };
    waiting.current = pending;
    const settle = (records: DailyRecordAnswer) => {
      if (waiting.current !== pending) return;
      waiting.current = undefined;
      if (alive()) decide(records);
      else dropped?.();
    };
    answer.then(settle, () => settle(undefined));
  };
  return {
    press,
    refused: saved && refusal.saved === saved ? refusal.times : 0,
  };
}

type EligibilityCheck = AiFeatureServices['overviewDailyEligibility'];

/** Both the dashboard and the pushed detail use the saved report's civil day
 * and its existing presentation owner, not a new report or model owner. */
export function dailyRefusalRead(
  saved:
    | Extract<OverviewDailyReportState, { status: 'saved' | 'unavailable' }>
    | undefined,
  check: EligibilityCheck,
  current: () => boolean,
): DailyRefusalRead | undefined {
  if (!saved || !check) return;
  const identity = saved.value.context.identity;
  return {
    owner: saved,
    identity,
    check,
    current: () =>
      current() &&
      saved.presentationOwner?.() !== false &&
      todayIdentity()?.key === identity.key,
  };
}
