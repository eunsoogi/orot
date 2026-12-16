import type {
  ConversationSessionOptions,
  ConversationSnapshot,
} from './conversationSessionTypes';

type SessionCursor = { readonly updatedAt: string; readonly id: string };

/** One History page of durable identities and the title each one shows. */
export type ListConversationSessions = (cursor?: SessionCursor) => Promise<{
  readonly items: readonly {
    readonly id: string;
    readonly updatedAt: string;
    readonly version: number;
    /** The saved title; absent when nothing shown can title it. */
    readonly title?: import('../storage/conversationSessionTitles').SavedSessionTitle;
  }[];
  readonly nextCursor: SessionCursor | null;
  /** First page only: every saved conversation History lists. */
  readonly total?: number;
}>;
type ListedItem = Awaited<
  ReturnType<ListConversationSessions>
>['items'][number];

/** History lists saved conversations one page at a time and reads no
 * answer or result; a listed conversation restores only when opened.
 * Hydration leaves the active draft selected and deduplicates sessions. */
export function createConversationHistoryLoader(input: {
  options: ConversationSessionOptions;
  snapshot: () => ConversationSnapshot;
  list: (
    items: readonly ListedItem[],
    current: () => boolean,
  ) => void | Promise<void>;
  lifecycle: () => number;
  disposed: () => boolean;
}) {
  // `next` is undefined before the first page and null after the last one.
  let pages: {
    lifecycle: number;
    next?: SessionCursor | null;
    total?: number;
  } | null = null;
  let queue: { promise: Promise<void>; lifecycle: number } | null = null;
  const known = (id: string) => {
    const { options } = input;
    return input
      .snapshot()
      .sessions.some(
        session =>
          session.listed?.id === id ||
          options.retention!.activeIdentity(session.id) === id,
      );
  };
  /** Record the page position before rows publish, so the count is current. */
  const read = async (
    started: number,
    cursor: SessionCursor | undefined,
    advance: (next: SessionCursor | null) => void,
  ) => {
    const page = await input.options.listSessions!(cursor);
    if (
      input.disposed() ||
      started !== input.lifecycle() ||
      pages?.lifecycle !== started
    )
      return;
    if (page.total !== undefined) pages.total = page.total;
    advance(page.nextCursor);
    const fresh: ListedItem[] = [];
    for (const item of page.items)
      if (
        Number.isFinite(Date.parse(item.updatedAt)) &&
        !known(item.id) &&
        !fresh.some(value => value.id === item.id)
      )
        fresh.push(item);
    if (fresh.length)
      await input.list(
        fresh,
        () => !input.disposed() && started === input.lifecycle(),
      );
  };
  const run = (step: (started: number) => Promise<void>) => {
    const { options } = input;
    if (!options.listSessions || !options.retention || input.disposed())
      return Promise.resolve();
    const started = input.lifecycle();
    if (pages?.lifecycle !== started) pages = { lifecycle: started };
    const previous =
      queue?.lifecycle === started ? queue.promise : Promise.resolve();
    const pending = previous
      .catch(() => {})
      .then(() =>
        input.disposed() || started !== input.lifecycle()
          ? undefined
          : step(started),
      );
    queue = { promise: pending, lifecycle: started };
    pending
      .finally(() => {
        if (queue?.promise === pending) queue = null;
      })
      .catch(() => {});
    return pending;
  };
  return {
    /** Read the newest page. Later pages already shown keep their place. */
    first: () =>
      run(started =>
        read(started, undefined, next => {
          if (pages && pages.next === undefined) pages.next = next;
        }),
      ),
    /** Read the page after the last one shown, if any. */
    more: () =>
      run(async started => {
        const cursor = pages?.lifecycle === started ? pages.next : null;
        if (!cursor) return;
        await read(started, cursor, next => {
          if (pages) pages.next = next;
        });
      }),
    /** Saved conversations counted by storage but not listed yet. */
    unlisted: () => {
      const { options } = input;
      if (pages?.lifecycle !== input.lifecycle() || !pages.next) return 0;
      const shown = input
        .snapshot()
        .sessions.filter(
          session =>
            session.listed || options.retention?.activeIdentity(session.id),
        ).length;
      return Math.max(0, (pages.total ?? 0) - shown);
    },
    /** Whether a later page may exist for the current lifecycle. */
    hasMore: () =>
      pages?.lifecycle === input.lifecycle() && Boolean(pages.next),
  };
}
