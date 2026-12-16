import { forgetDerivedDatabaseKeys } from './derivedDatabaseKeys';

const runtime = globalThis as { __OPSQLiteProxy?: unknown };
const original = runtime.__OPSQLiteProxy;

afterEach(() => {
  runtime.__OPSQLiteProxy = original;
});

test('asks native storage to drop derived keys without passing or receiving data', () => {
  const forget = jest.fn(() => undefined);
  runtime.__OPSQLiteProxy = { forgetDerivedDatabaseKeys: forget };
  expect(forgetDerivedDatabaseKeys()).toBeUndefined();
  expect(forget).toHaveBeenCalledTimes(1);
  expect(forget).toHaveBeenCalledWith();
});

test('does nothing where the SQLCipher driver is not installed', () => {
  runtime.__OPSQLiteProxy = undefined;
  expect(() => forgetDerivedDatabaseKeys()).not.toThrow();
  runtime.__OPSQLiteProxy = { forgetDerivedDatabaseKeys: 'not a function' };
  expect(() => forgetDerivedDatabaseKeys()).not.toThrow();
});
