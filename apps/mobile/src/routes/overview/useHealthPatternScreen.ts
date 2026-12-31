import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PatternComposerOrigin } from '../../ragConversation/healthPatternComposerTurn';
import type {
  ComparableHealthPattern,
  HealthPatternScreenOutcome,
  HealthPatternScreenOwner,
  HealthPatternWindowWeeks,
  PreparedHealthPatternQuestion,
} from './healthPatternScreenTypes';

type Notice = Exclude<HealthPatternScreenOutcome, ComparableHealthPattern>;
type ViewState = {
  readonly owner: HealthPatternScreenOwner;
  readonly latest?: ComparableHealthPattern;
  readonly notice?: Notice;
  readonly busy: boolean;
};

export function useHealthPatternScreen(owner: HealthPatternScreenOwner) {
  const owned = useSyncExternalStore(owner.subscribe, owner.ownsData);
  const activation = useRef(0);
  const captured = activation.current;
  const initial = (): ViewState => ({
    owner,
    latest: owner.initialOutcome,
    busy: false,
  });
  const [view, setView] = useState(initial);
  const displayed = view.owner === owner ? view : initial();
  const pending = useRef<object | undefined>(undefined);
  const mountedOwner = useRef<HealthPatternScreenOwner | undefined>(undefined);
  useLayoutEffect(() => {
    mountedOwner.current = owner;
    const stop = owner.subscribe(() => {
      if (owner.ownsData() && owner.canAct()) return;
      // An old press may not act after the return. A request that already
      // started goes on, also while this screen is covered or gone.
      activation.current++;
      setView(previous =>
        previous.owner !== owner
          ? previous
          : owner.ownsData()
            ? { ...previous }
            : { owner, busy: false },
      );
    });
    return () => {
      mountedOwner.current = undefined;
      pending.current = undefined;
      stop();
    };
  }, [owner]);

  async function select(
    selected: PreparedHealthPatternQuestion,
    weeks: HealthPatternWindowWeeks,
    parent?: {
      signal: AbortSignal;
      isCurrent: () => boolean;
      origin: PatternComposerOrigin;
    },
  ): Promise<HealthPatternScreenOutcome> {
    const cancelled = { status: 'cancelled' } as const;
    if (
      mountedOwner.current !== owner ||
      !owner.ownsData() ||
      // A press needs the open screen. A sent message was already admitted.
      (!parent && (activation.current !== captured || !owner.canAct())) ||
      pending.current ||
      parent?.signal.aborted ||
      parent?.isCurrent() === false ||
      !owner.windows.some(
        window => window.weeks === weeks && window.questions.includes(selected),
      )
    )
      return cancelled;
    const signal = parent?.signal ?? new AbortController().signal;
    const operation = {};
    pending.current = operation;
    setView({ owner, latest: displayed.latest, busy: true });
    let outcome: HealthPatternScreenOutcome;
    try {
      outcome = await owner.launchSelected(selected, {
        weeks,
        signal,
        isCurrent: () => !signal.aborted,
        composerOrigin: parent?.origin,
      });
    } catch {
      outcome = { status: 'failed' };
    }
    if (pending.current !== operation) return outcome;
    pending.current = undefined;
    if (
      !owner.ownsData() ||
      (outcome.status === 'cancelled' && !owner.canAct())
    )
      setView(previous =>
        previous.owner === owner ? { ...previous, busy: false } : previous,
      );
    else if ('references' in outcome)
      setView({ owner, latest: outcome, busy: false });
    else
      setView({
        owner,
        latest: displayed.latest,
        notice: outcome,
        busy: false,
      });
    return outcome;
  }
  return { owned, select, ...displayed };
}
