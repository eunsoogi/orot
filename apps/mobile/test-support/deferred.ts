/** Each operation gets its own resolver, including simultaneous outstanding reads. */
export function deferred<T = void>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => {
    resolve = done;
  });
  return { promise, resolve };
}

/** Pause a transaction or a callback until the test releases it. */
export function gate() {
  const { promise: wait, resolve: release } = deferred();
  return { wait, release };
}
