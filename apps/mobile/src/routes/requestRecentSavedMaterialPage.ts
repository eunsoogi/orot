import {
  bindRecentDiagnosticPage,
  startRecentReadAttempt,
} from '../providers/recentReadAttempt';
import {
  observeRecentReadStage,
  enterRecentReadGate,
} from './recentSavedMaterialReadDiagnostics';
import {
  isWitnessedPage,
  type RecentPageRow,
  type RecentPageWitness,
  type RecentPageRequestPorts,
} from './recentSavedMaterialPageTypes';
export type {
  LoadRecentPage,
  RecentPage,
  RecentPageRow,
  RecentPageState,
  RecentPageWitness,
} from './recentSavedMaterialPageTypes';
import { BoundReadRevisionChanged } from '../storage/boundReadResultWitness';
import { recentPageSize } from './RecordsRecentTimeline';
import { linkRecentRefresh, type RecentPageRefresh } from './recentPageRefresh';
import { recoverRecentRead } from './recentReadRecovery';
export async function requestRecentSavedMaterialPage<Row extends RecentPageRow>(
  ports: RecentPageRequestPorts<Row>,
  before?: Row,
  epoch?: RecentPageRefresh,
  expectedCursor?: RecentPageRow,
) {
  const {
    captureCurrent,
    canAccess,
    onPageAttempt,
    load,
    refuse,
    forgetWitnesses,
    pending,
    generation,
    witnesses,
    published,
    setRows,
    setMore,
    setState,
  } = ports;
  const inTab = captureCurrent();
  // A native owner can retire before React publishes the replacement loader.
  // Its old operation may not publish or turn that gap into a Retry alert.
  const ownsRead = () =>
    inTab() && canAccess() && (load.sourceIsCurrent?.() ?? true);
  if (!enterRecentReadGate(inTab, canAccess, load, pending)) return false;
  const cursor =
    before &&
    (load.cursorForPageRow
      ? load.cursorForPageRow(before)
      : { createdAt: before.createdAt, key: before.key });
  if (before && !cursor) {
    refuse();
    return false;
  }

  // Reprove a retry's cursor against the same source, never a replacement cursor.
  if (
    expectedCursor &&
    (!cursor ||
      cursor.key !== expectedCursor.key ||
      cursor.createdAt !== expectedCursor.createdAt)
  )
    return false;
  const attempt =
    before && cursor
      ? ({
          kind: 'continuation',
          tail: before,
          cursor: { key: cursor.key, createdAt: cursor.createdAt },
        } as const)
      : ({ kind: 'first' } as const);
  const operation = new AbortController();
  pending.current = operation;
  startRecentReadAttempt(operation.signal);
  const current = () => ownsRead() && !operation.signal.aborted;
  let retained = false;
  let publishedWitness = false;
  let witness: RecentPageWitness | undefined;
  const release = () => {
    unlink?.();
    if (!publishedWitness) witness?.dispose?.();
    if (pending.current !== operation) return;
    pending.current = null;
    if (epoch)
      setState(previous => (previous === 'loading' ? 'ready' : previous));
  };
  const unlink = epoch && linkRecentRefresh(epoch, operation, release);
  // Ownership only: the read asks no app-side protection witness. A real
  // storage failure surfaces from the source read itself.
  const verify = () => Promise.resolve(current());
  try {
    onPageAttempt?.('start', attempt);
    setState('loading');
    if (!(await verify()) || !current()) return false;
    const read = () =>
      observeRecentReadStage(
        'recent_records_source_read',
        current,
        () =>
          load(cursor ?? undefined, {
            signal: operation.signal,
            canRetry: verify,
            isCurrent: current,
          }),
        operation.signal,
      );
    const checkWitness = async (restart?: true) => {
      if (!(await verify())) return false;
      if (!witness) return current();
      let valid = false;
      try {
        valid = restart
          ? await witness.verify(true)
          : witness.isCurrent() && (await witness.verify());
        if (restart && current()) witness.requireCurrent?.();
      } catch (error) {
        if (restart && error instanceof BoundReadRevisionChanged) throw error;
        // Failed database reproof is not authority to keep a protected page.
      }
      if (!current()) return false;
      if (!valid || !witness.isCurrent()) {
        refuse();
        return false;
      }
      return true;
    };
    const checkPage = (restart?: true) =>
      observeRecentReadStage(
        'recent_records_reproof',
        current,
        () => checkWitness(restart),
        operation.signal,
      );
    const pageIsCurrent = () => current() && (witness?.isCurrent() ?? true);
    const candidate = async () => {
      const response = await read();
      const restart = !before && !epoch ? true : undefined;
      let rows: readonly Row[];
      let more: boolean;
      if (isWitnessedPage(response)) {
        witness = response.witness;
        let step = response;
        while (step.kind === 'pending') {
          // Advance only the still-private cursor. Visible rows are not staged.
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          if (!(await checkPage(restart)) || !pageIsCurrent()) return null;
          const next = await step.advance();
          if (!current()) return null;
          if (next.witness !== witness) {
            refuse();
            return null;
          }
          step = next;
        }
        rows = step.rows;
        more = step.more;
      } else {
        rows = response;
        more = response.length === recentPageSize;
      }
      return (await checkPage(restart)) && pageIsCurrent()
        ? { rows, more }
        : null;
    };
    const result = await recoverRecentRead({
      read: candidate,
      reset() {
        witness?.dispose?.();
        witness = undefined;
      },
      verify,
      current,
      signal: operation.signal,
      firstPage: !before,
    });
    if (!result || !current()) return false;
    if (!pageIsCurrent()) {
      refuse();
      return false;
    }
    const { rows, more: hasMore } = result;
    const publish = () => {
      // A selection queued on a replaced prefix cannot open after publication.
      if (epoch) generation.current += 1;
      if (!before) forgetWitnesses();
      if (witness && rows.length) {
        for (const row of rows) witnesses.current.set(row, witness);
        publishedWitness = true;
      }
      published.current = before ? [...published.current, ...rows] : rows;
      if (!before)
        bindRecentDiagnosticPage(operation.signal, published.current);
      setRows(published.current);
      setMore(hasMore);
      setState('ready');
    };
    if (epoch) {
      // Hold the exact cursor operation until every required stream can publish together.
      epoch.stage({
        isCurrent: pageIsCurrent,
        verify: checkPage,
        publish,
        release,
      });
      retained = true;
    } else publish();
    return true;
  } catch (error) {
    if (current()) {
      if (witness && error instanceof BoundReadRevisionChanged) refuse();
      else {
        onPageAttempt?.('failed', attempt);
        setState('failed');
      }
      epoch?.fail();
    }
    return false;
  } finally {
    if (!retained) release();
  }
}
