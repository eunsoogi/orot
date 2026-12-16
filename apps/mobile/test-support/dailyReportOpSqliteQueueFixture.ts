import { openOpSqliteFileQueue as openQueue } from './opSqliteFileQueueFixture';

/** Daily report races observe successful commits only. Keep the same installed
 * transaction scheduler, database, event stream and disposal as other readers. */
export function openOpSqliteFileQueue() {
  const { database, events, mark, observeControl, observeSubmit, close } =
    openQueue();
  return {
    database,
    events,
    mark,
    observeSubmit,
    observeCommit(callback?: () => void) {
      observeControl(
        callback &&
          (query => {
            if (/^COMMIT(?:;|$)/.test(query)) callback();
          }),
      );
    },
    close,
  };
}
