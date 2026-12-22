import { LocalEvidenceIdentifiers } from '../evidenceIdentifiers';

const registered = ['ab', 'record-1', 'record-12', 'bc', 'record-123', 'abc'];

const identifiers = () => {
  const value = new LocalEvidenceIdentifiers();
  registered.forEach(item => value.register(item));
  return value;
};

test('a longer identifier is replaced before one that starts it', () => {
  expect(identifiers().redact('record-123 record-12 record-1')).toBe(
    'local-id-5 local-id-3 local-id-2',
  );
});

test('identifiers of one length are replaced in registration order', () => {
  expect(identifiers().redact('xabcx abx')).toBe('xlocal-id-6x local-id-1x');
  const overlapping = new LocalEvidenceIdentifiers();
  overlapping.register('bc');
  overlapping.register('ab');
  expect(overlapping.redact('abc')).toBe('alocal-id-1');
});

test('restored identifiers replace the same text', () => {
  const original = identifiers();
  const restored = LocalEvidenceIdentifiers.restore(original.snapshot());
  const text = 'record-1234 abc bc record-1';
  const matches = jest.fn();
  expect(restored.snapshot()).toEqual(original.snapshot());
  expect(restored.redact(text)).toBe(original.redact(text));
  expect(restored.redact(text, '[id]', matches)).toBe('[id]4 [id] [id] [id]');
  expect(matches).toHaveBeenCalledTimes(4);
});
