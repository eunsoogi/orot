import { AppState } from 'react-native';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { timelineIdentity } from './healthTimelinePresentation';
import {
  readTimelinePage,
  readTimelineRecord,
  type TimelineFilter,
  type TimelineQuery,
  type TimelineRecord,
} from './healthTimelineRecords';
import {
  captureTimelineReadOwner,
  isCurrentTimelineReadRevision,
  isCurrentTimelineReadSession,
  TimelineReadRestricted,
  TimelineReadRetired,
  type TimelineReadSession,
  type TimelineAccess,
  type readProtectedTimeline,
} from './timelineReadAccess';
type ReadPage = Awaited<ReturnType<typeof readTimelinePage>>;
type PageState = ReadPage & {
  readonly status: 'loading' | 'ready' | 'failed' | 'restricted';
};
const initialPage: PageState = {
  status: 'loading',
  records: [],
  next: undefined,
};
/** Keeps pending pages and point reads tied to this mounted filter and protection generation. */
export function useTimelineResults(
  access: TimelineAccess,
  ready: boolean,
  read: typeof readProtectedTimeline,
  range: TimelineQuery['range'] | null,
  kind: TimelineFilter | null,
  calendarAllowed: boolean,
  onDetailState: (state: 'opened' | 'closed' | 'retired') => void,
) {
  const [page, setPage] = useState<PageState>(initialPage);
  const [attempt, setAttempt] = useState(0);
  const selection = useRef(0);
  const reading = useRef(false);
  const [detail, setDetail] = useState<
    TimelineRecord | 'loading' | 'missing' | 'failed' | null
  >(null);
  const lifetime = useRef<{
    active: boolean;
    session: TimelineReadSession;
  } | null>(null);
  const from = range?.from;
  const to = range?.to;
  const query = useMemo(
    () => (from && to ? { range: { from, to }, kind, calendarAllowed } : null),
    [from, to, kind, calendarAllowed],
  );
  const scopeRef = useRef<{
    query: TimelineQuery;
    read: typeof readProtectedTimeline;
    attempt: number;
    session: TimelineReadSession;
    settled: boolean;
  } | null>(null);
  const discardReplacedOwner = useCallback(() => {
    const scope = scopeRef.current;
    if (!scope || isCurrentTimelineReadSession(scope.session)) return;
    // Calendar permission can still be pending or inconclusive on return.
    // A different local database retires all rendered content immediately.
    if (lifetime.current) lifetime.current.active = false;
    scope.session = {};
    scope.settled = false;
    setPage(initialPage);
    setDetail(null);
    onDetailState('retired');
  }, [onDetailState]);
  useLayoutEffect(() => {
    const phase = AppState.addEventListener('change', value => {
      if (value === 'active') discardReplacedOwner();
    });
    return () => phase.remove();
  }, [discardReplacedOwner]);
  useLayoutEffect(() => {
    if (!ready) {
      if (detail === 'loading') {
        selection.current++;
        setDetail(null);
        onDetailState('closed');
      }
      setPage(previous =>
        previous.status === 'loading' && previous.records.length
          ? { ...previous, status: 'ready' }
          : previous,
      );
    }
  }, [detail, onDetailState, ready]);
  useLayoutEffect(() => {
    if (access !== 'allowed' || !query || !ready) return;
    let scope = scopeRef.current;
    if (
      !scope ||
      scope.query !== query ||
      scope.read !== read ||
      scope.attempt !== attempt
    ) {
      scope = { query, read, attempt, session: {}, settled: false };
      scopeRef.current = scope;
    }
    discardReplacedOwner();
    if (!isCurrentTimelineReadRevision(scope.session)) {
      scope.session = {};
      scope.settled = false;
      setPage(previous => ({ ...previous, status: 'loading' }));
      setDetail(null);
      onDetailState('closed');
    }
    const generation = { active: true, session: scope.session };
    lifetime.current = generation;
    if (!scope.settled)
      read(sql => readTimelinePage(sql, query), generation.session).then(
        result => {
          if (generation.active) {
            scope.settled = true;
            setPage({ ...result, status: 'ready' });
          }
        },
        error => {
          if (generation.active) {
            scope.settled = true;
            setPage({
              ...initialPage,
              status:
                error instanceof TimelineReadRestricted
                  ? 'restricted'
                  : 'failed',
            });
          }
        },
      );
    return () => {
      generation.active = false;
      reading.current = false;
    };
  }, [
    access,
    attempt,
    discardReplacedOwner,
    onDetailState,
    query,
    read,
    ready,
  ]);
  async function loadMore() {
    const generation = lifetime.current;
    if (
      !scopeRef.current?.settled ||
      !generation?.active ||
      !query ||
      !page.next ||
      reading.current
    )
      return;
    reading.current = true;
    setPage({ ...page, status: 'loading' });
    try {
      const result = await read(
        sql => readTimelinePage(sql, query, page.next),
        generation.session,
      );
      if (!generation.active) return;
      // Keep source identity scoped to its family, even if a source changes during paging.
      const seen = new Set(page.records.map(timelineIdentity));
      setPage({
        status: 'ready',
        records: [
          ...page.records,
          ...result.records.filter(row => !seen.has(timelineIdentity(row))),
        ],
        next: result.next,
      });
    } catch (error) {
      if (generation.active) {
        if (error instanceof TimelineReadRetired) {
          if (detail !== null) onDetailState('retired');
          setDetail(null);
          setPage({ ...initialPage, status: 'failed' });
        } else if (error instanceof TimelineReadRestricted) {
          if (detail !== null) onDetailState('retired');
          setDetail(null);
          setPage({ ...initialPage, status: 'restricted' });
        } else {
          setPage({ ...page, status: 'failed' });
        }
      }
    } finally {
      if (generation.active) reading.current = false;
    }
  }
  async function openRecord(row: TimelineRecord) {
    const generation = lifetime.current;
    if (!scopeRef.current?.settled || !generation?.active) return;
    const request = ++selection.current;
    onDetailState('opened');
    setDetail('loading');
    try {
      const result = await read(
        sql =>
          readTimelineRecord(
            sql,
            { kind: row.kind, id: row.record.id },
            calendarAllowed,
          ),
        generation.session,
      );
      if (generation.active && selection.current === request)
        setDetail(result ?? 'missing');
    } catch (error) {
      if (!generation.active || selection.current !== request) return;
      if (error instanceof TimelineReadRetired) {
        onDetailState('retired');
        setDetail(null);
        setPage({ ...initialPage, status: 'failed' });
      } else if (error instanceof TimelineReadRestricted) {
        onDetailState('retired');
        setDetail(null);
        setPage({ ...initialPage, status: 'restricted' });
      } else {
        setDetail('failed');
      }
    }
  }
  function closeDetail() {
    selection.current++;
    onDetailState('closed');
    setDetail(null);
  }
  function retry() {
    setPage(initialPage);
    setAttempt(value => value + 1);
  }
  return {
    page,
    detail,
    loadMore,
    openRecord,
    closeDetail,
    retry,
    captureOwner: () =>
      captureTimelineReadOwner(scopeRef.current?.session.owner),
  };
}
