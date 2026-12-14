import { beginAsyncIterable } from '../src';

describe('beginAsyncIterable', () => {
  it('pulls the first item immediately and replays all items in order', async () => {
    let started = false;
    async function* source() {
      started = true;
      yield 'first';
      yield 'second';
    }

    const begun = beginAsyncIterable(source());
    expect(started).toBe(true);

    const values: string[] = [];
    for await (const item of begun) {
      values.push(item);
    }
    expect(values).toEqual(['first', 'second']);
  });

  it('forwards early return to the underlying iterator', async () => {
    let closed = false;
    async function* source() {
      try {
        yield 'first';
        yield 'second';
      } finally {
        closed = true;
      }
    }

    const begun = beginAsyncIterable(source());
    const iterator = begun[Symbol.asyncIterator]();
    expect(await iterator.next()).toEqual({ value: 'first', done: false });
    await iterator.return?.();
    expect(closed).toBe(true);
  });
});
