import { forgetDerivedDatabaseKeys } from './derivedDatabaseKeys';

const global = globalThis as { __orotForgetDerivedDatabaseKeys?: unknown };

afterEach(() => {
  delete global.__orotForgetDerivedDatabaseKeys;
});

test('asks native storage to drop derived keys without passing or receiving data', () => {
  const forget = jest.fn(() => undefined);
  global.__orotForgetDerivedDatabaseKeys = forget;
  expect(forgetDerivedDatabaseKeys()).toBeUndefined();
  expect(forget).toHaveBeenCalledTimes(1);
  expect(forget).toHaveBeenCalledWith();
});

test('does nothing where the native app factory is not installed', () => {
  expect(() => forgetDerivedDatabaseKeys()).not.toThrow();
  global.__orotForgetDerivedDatabaseKeys = 'not a function';
  expect(() => forgetDerivedDatabaseKeys()).not.toThrow();
});
