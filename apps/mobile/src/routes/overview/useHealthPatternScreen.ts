import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { PatternComposerOrigin } from '../../ragConversation/healthPatternComposerTurn';
import type {
  ComparableHealthPattern,
  HealthPatternScreenOutcome,
  HealthPatternScreenOwner,
  HealthPatternWindowWeeks,
  PreparedHealthPatternQuestion,
} from './healthPatternScreenTypes';

type Notice = Exclude<
  HealthPatternScreenOutcome,
  ComparableHealthPattern
>['status'];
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
  const pending = useRef<AbortController | undefined>(undefined);
  const mountedOwner = useRef<HealthPatternScreenOwner | undefined>(undefined);
  useLayoutEffect(() => {
    mountedOwner.current = owner;
    const cancel = () => {
      pending.current?.abort();
      pending.current = undefined;
    };
    const stop = owner.subscribe(() => {
      if (owner.ownsData() && owner.canAct()) return;
      activation.current++;
      cancel();
      setView(previous =>
        previous.owner !== owner
          ? previous
          : owner.ownsData()
            ? { ...previous, busy: false }
            : { owner, busy: false },
      );
    });
    return () => {
      mountedOwner.current = undefined;
      cancel();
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
      activation.current !== captured ||
      !owner.ownsData() ||
      !owner.canAct() ||
      pending.current ||
      parent?.signal.aborted ||
      parent?.isCurrent() === false ||
      !owner.windows.some(
        window => window.weeks === weeks && window.questions.includes(selected),
      )
    )
      return cancelled;
    const operation = new AbortController();
    pending.current = operation;
    const abort = () => operation.abort();
    parent?.signal.addEventListener('abort', abort, { once: true });
    const current = () =>
      mountedOwner.current === owner &&
      pending.current === operation &&
      !operation.signal.aborted &&
      owner.ownsData() &&
      owner.canAct() &&
      parent?.isCurrent() !== false;
    setView({ owner, latest: displayed.latest, busy: true });
    let outcome: HealthPatternScreenOutcome;
    try {
      await Promise.resolve();
      outcome = current()
        ? await owner.launchSelected(selected, {
            weeks,
            signal: operation.signal,
            isCurrent: current,
            composerOrigin: parent?.origin,
          })
        : cancelled;
    } catch {
      outcome = { status: 'failed' };
    } finally {
      parent?.signal.removeEventListener('abort', abort);
    }
    if (!current()) {
      if (pending.current === operation) {
        pending.current = undefined;
        setView(previous =>
          previous.owner === owner ? { ...previous, busy: false } : previous,
        );
      }
      return cancelled;
    }
    pending.current = undefined;
    if (
      outcome.status === 'ready' ||
      outcome.status === 'no-meaningful-difference'
    )
      setView({ owner, latest: outcome, busy: false });
    else
      setView({
        owner,
        latest: displayed.latest,
        notice: outcome.status,
        busy: false,
      });
    return outcome;
  }
  return { owned, select, ...displayed };
}
