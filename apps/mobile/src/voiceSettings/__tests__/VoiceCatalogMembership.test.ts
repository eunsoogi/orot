import { createVoiceCatalogMembership } from '../voiceCatalogMembership';

test('a retained row keeps its receipt but a later reappearance cannot reauthorize an old chooser', () => {
  let revision = 0;
  const state = createVoiceCatalogMembership(() => revision);
  const initial = { ids: ['removed', 'retained'] };
  const first = state.proof(0, initial, state.stamp())!;
  expect(first.isCurrent('removed')).toBe(true);
  const missing = { ids: ['retained'] };
  const withdrawal = state.accept(0, missing, false);
  expect(withdrawal.retiresPrior).toBe(true);
  expect(withdrawal.settlement.retains('removed')).toBe(false);
  expect(withdrawal.settlement.retains('retained')).toBe(true);
  expect(first.isCurrent('removed')).toBe(false);
  expect(first.isCurrent('retained')).toBe(true);

  const now = { ids: ['removed', 'retained', 'new'] };
  const reappearance = state.accept(0, now, false);
  const resumed = state.proof(0, now, state.stamp())!;
  expect(reappearance.retiresPrior).toBe(false);
  expect(
    ['removed', 'retained', 'new'].filter(reappearance.settlement.retains),
  ).toEqual(['retained']);
  expect(first.isCurrent('removed')).toBe(false);
  expect(first.isCurrent('new')).toBe(false);
  expect(resumed.isCurrent('removed')).toBe(true);
  expect(resumed.isCurrent('new')).toBe(true);

  revision += 1;
  expect(first.isCurrent('retained')).toBe(false);
  expect(resumed.isCurrent('removed')).toBe(false);
});

test('an earlier authoritative cutoff updates retained proof and invalidates older cache', () => {
  const state = createVoiceCatalogMembership(() => 1);
  const initial = { ids: ['row'] };
  const wasCurrent = state.proof(1, initial, state.stamp())!;
  const future = {
    ids: ['row'],
    shutdownDates: [['row', '2099-12-31']] as const,
  };
  const accepted = state.accept(1, future, false);
  expect(accepted.retiresPrior).toBe(true);
  expect(accepted.settlement.retains('row')).toBe(true);
  expect(wasCurrent.isCurrent('row')).toBe(true);
  expect(wasCurrent.shutdownDate('row')).toBe('2099-12-31');

  const ended = {
    ids: ['row'],
    shutdownDates: [['row', '2000-01-01']] as const,
  };
  const stopped = state.accept(1, ended, false);
  expect(stopped.retiresPrior).toBe(true);
  expect(stopped.settlement.retains('row')).toBe(false);
  expect(wasCurrent.isCurrent('row')).toBe(false);
});
