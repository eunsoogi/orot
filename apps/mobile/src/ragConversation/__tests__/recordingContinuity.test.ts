import { selectedReferenceRecheck } from '../selectedReferenceRecheck';

const row = {
  kind: 'audio_recording' as const,
  owner: {},
  id: 'synthetic',
  revision: 'unchanged',
};

it('retires the old selection across an unseen restore and permits a new pick', () => {
  const original = Symbol();
  let active = original;
  const resolve = () => active;
  const previous = selectedReferenceRecheck(row, resolve);
  expect(previous({ ...row })).toBe(true);
  // The synthetic owner revoked the original between checks.
  active = Symbol();
  const restored = { ...row };
  expect(previous(restored)).toBe(false);
  const next = selectedReferenceRecheck(restored, resolve);
  expect(next(restored)).toBe(true);
  active = original;
  expect(previous(row)).toBe(false);
  expect(next(row)).toBe(false);
});

it('cannot acquire missing proof late or recover after losing proof', () => {
  const token = Symbol();
  let active: symbol | null = null;
  const resolve = () => active;
  const missing = selectedReferenceRecheck(row, resolve);
  active = token;
  expect(missing(row)).toBe(false);
  const check = selectedReferenceRecheck(row, resolve);
  expect(check(row)).toBe(true);
  active = null;
  expect(check(row)).toBe(false);
  active = token;
  expect(check(row)).toBe(false);
  expect(selectedReferenceRecheck(row, resolve)(row)).toBe(true);
});

it('rejects lookup errors and globally reusable symbols', () => {
  const unavailable = () => {
    throw new Error('unavailable');
  };
  expect(selectedReferenceRecheck(row, unavailable)(row)).toBe(false);
  const shared = () => Symbol.for('synthetic-shared');
  expect(selectedReferenceRecheck(row, shared)(row)).toBe(false);
});
