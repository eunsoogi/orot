import { selectedReferenceRecheck } from '../selectedReferenceRecheck';

// Synthetic owner keeps one registration live for the metadata controls.
const registration = Symbol();
const resolve = () => registration;
const recording = {
  kind: 'audio_recording' as const,
  owner: {},
  id: 'same-id',
  revision: 'r1',
};
const report = {
  ...recording,
  kind: 'visit_questions' as const,
  incarnation: 1,
  savedAt: '2026-01-01T00:00:00Z',
};
const possibility = { ...report, kind: 'disease_possibilities' as const };

for (const source of [recording, report, possibility]) {
  it(`${source.kind}: deletion retires even a restored identical row`, () => {
    const check = selectedReferenceRecheck(source, resolve);
    expect(check({ ...source })).toBe(true);
    expect(check(null)).toBe(false);
    expect(check(source)).toBe(false);
  });

  it(`${source.kind}: an in-place revision change retires the selection`, () => {
    const row = { ...source };
    const check = selectedReferenceRecheck(row, resolve);
    row.revision = 'r2';
    expect(check(row)).toBe(false);
    expect(check(source)).toBe(false);
    expect(selectedReferenceRecheck(row, resolve)(row)).toBe(true);
  });

  it(`${source.kind}: refuses replacement owners, IDs and empty revisions`, () => {
    const other = { ...source, owner: {} };
    expect(selectedReferenceRecheck(source, resolve)(other)).toBe(false);
    expect(
      selectedReferenceRecheck(source, resolve)({ ...source, id: 'b' }),
    ).toBe(false);
    const blank = { ...source, revision: '' };
    expect(selectedReferenceRecheck(blank, resolve)(blank)).toBe(false);
  });
}

it('does not substitute another source with the same ID and revision', () => {
  expect(selectedReferenceRecheck(recording, resolve)(report)).toBe(false);
  expect(selectedReferenceRecheck(report)(recording)).toBe(false);
  expect(selectedReferenceRecheck(report)(possibility)).toBe(false);
});

it('rejects a recreated bookmark even with the original revision', () => {
  const replacement = { ...report, incarnation: 2 };
  expect(selectedReferenceRecheck(report)(replacement)).toBe(false);
  expect(
    selectedReferenceRecheck(report)({ ...report, savedAt: 'later' }),
  ).toBe(false);
});
