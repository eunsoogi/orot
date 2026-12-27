import { fitClassificationReaderGeometry } from '../classificationReaderGeometry';

const preferred = { size: 160, centerOffset: 136, captionTop: 304 };

test('ordinary and expanded fitting geometry retains the existing circle anchor', () => {
  expect(
    fitClassificationReaderGeometry(preferred, 594, 432, 44, 60, true),
  ).toEqual({ ...preferred, available: 84, contentHeight: 432 });
  expect(
    fitClassificationReaderGeometry(preferred, 594, 432, 88, 100, false),
  ).toEqual({ ...preferred, available: 40, contentHeight: 432 });
});

test('expanded measured line owns the room formerly consumed by the centered circle', () => {
  expect(
    fitClassificationReaderGeometry(preferred, 594, 432, 88, 100, true),
  ).toEqual({
    size: 160,
    centerOffset: 0,
    captionTop: 168,
    available: 176,
    contentHeight: 432,
  });
});

test('short expanded geometry scrolls a complete measured line and 44-point controls', () => {
  expect(
    fitClassificationReaderGeometry(
      { size: 44, centerOffset: 33, captionTop: 85 },
      272,
      110,
      44,
      100,
      true,
    ),
  ).toEqual({
    size: 44,
    centerOffset: 0,
    captionTop: 52,
    available: 100,
    contentHeight: 196,
  });
});
