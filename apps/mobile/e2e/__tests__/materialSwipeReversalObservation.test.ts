import { observeMaterialSwipeReversal } from '../materialSwipeReversalObservation';

const row = 'generated-report-swipe-summary:synthetic-routes-possibilities';
type Sample = ReturnType<typeof observeMaterialSwipeReversal>;

function emit(
  observe: Sample,
  phase: Parameters<Sample>[1],
  dx: number,
  dy = 0,
  options: {
    id?: number;
    active?: number;
    open?: boolean;
    rowID?: string;
  } = {},
) {
  const {
    id = 1,
    active = phase === 'release' ? 0 : 1,
    open = true,
    rowID = row,
  } = options;
  const contact = { identifier: id };
  const event = {
    nativeEvent: {
      changedTouches: [contact],
      touches: Array.from({ length: active }, () => contact),
    },
  };
  observe(rowID, phase, event, { dx, dy }, open);
}

test('records one same-contact reversal whose release would fail the previous net displacement check', () => {
  const report = jest.fn();
  const observe = observeMaterialSwipeReversal(report);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    emit(observe, 'grant', 0);
    emit(observe, 'move', -60);
    emit(observe, 'move', -20);
    emit(observe, 'release', -4, 6);
  }
  expect(report).toHaveBeenCalledTimes(1);
  expect(report).toHaveBeenCalledWith({
    pull: 60,
    heldReturn: 40,
    releaseX: -4,
    releaseY: 6,
  });
});

test('requires the reversal threshold while the contact is still down', () => {
  const report = jest.fn();
  const observe = observeMaterialSwipeReversal(report);
  emit(observe, 'grant', 0);
  emit(observe, 'move', -60);
  emit(observe, 'move', -25);
  emit(observe, 'release', -4, 6);
  expect(report).not.toHaveBeenCalled();
});

test.each([
  'two strokes',
  'wrong contact',
  'multiple contacts',
  'terminated',
  'foreign row',
  'closed row',
] as const)('does not record %s as a continuous release', caseName => {
  const report = jest.fn();
  const observe = observeMaterialSwipeReversal(report);
  emit(observe, 'grant', 0, 0, {
    open: caseName !== 'closed row',
    rowID: caseName === 'foreign row' ? 'other-synthetic-row' : row,
  });
  emit(observe, 'move', -60, 0, {
    active: caseName === 'multiple contacts' ? 2 : 1,
  });
  // Satisfy the held-return threshold so each control exercises its own guard.
  emit(observe, 'move', -20);
  if (caseName === 'two strokes') {
    emit(observe, 'release', -60);
    emit(observe, 'grant', 0, 0, { id: 2 });
    emit(observe, 'move', 56, 0, { id: 2 });
  }
  if (caseName === 'terminated') emit(observe, 'terminate', -60);
  emit(observe, 'release', -4, 6, {
    id: caseName === 'wrong contact' || caseName === 'two strokes' ? 2 : 1,
  });
  expect(report).not.toHaveBeenCalled();
});
