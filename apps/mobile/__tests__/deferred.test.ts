import { deferred, gate } from '../test-support/deferred';

test('independent pending reads can resolve out of order', async () => {
  const first = deferred<string>();
  const second = deferred<string>();
  const completed: string[] = [];
  const firstRead = first.promise.then(value => completed.push(value));
  second.resolve('second');
  await second.promise.then(value => completed.push(value));
  expect(completed).toEqual(['second']);
  first.resolve('first');
  await firstRead;
  expect(completed).toEqual(['second', 'first']);
});

test('releasing one gate twice leaves its peer pending', async () => {
  const first = gate();
  const second = gate();
  const entered = jest.fn();
  const resumed = second.wait.then(entered);
  first.release();
  first.release();
  await first.wait;
  expect(entered).not.toHaveBeenCalled();
  second.release();
  await resumed;
  expect(entered).toHaveBeenCalledTimes(1);
});
