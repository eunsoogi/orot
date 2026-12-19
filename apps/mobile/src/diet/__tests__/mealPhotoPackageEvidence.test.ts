import { decodeMealPhotoPackageEvidence } from '../mealPhotoPackageEvidence';

const ids = ['authorized-a', 'authorized-b'];
const group = (
  photoId: string,
  lines: readonly unknown[] = [],
  complete = true,
) => ({ photoId, lines, complete });

test('keeps eight bounded lines independently for up to three admitted photos', () => {
  const validIds = [...ids, 'authorized-c'];
  const lines = Array.from({ length: 8 }, (_, i) => String(i));
  const proven = validIds.map(id => group(id, lines));
  expect(decodeMealPhotoPackageEvidence(validIds, proven)).toEqual(proven);
});

test.each([
  ['missing group', [group(ids[0]!)]],
  ['duplicate owner', [group(ids[0]!), group(ids[0]!)]],
  ['reordered groups', [group(ids[1]!), group(ids[0]!)]],
  [
    'an extra unauthorized photo',
    [group(ids[0]!), group(ids[1]!), group('other')],
  ],
  ['legacy flat response', ['some text']],
  ['no completeness proof', [{ photoId: ids[0]!, lines: [] }, group(ids[1]!)]],
  ['overflow', [group(ids[0]!, Array(9).fill('text')), group(ids[1]!)]],
  ['invalid text', [group(ids[0]!, [false]), group(ids[1]!)]],
  ['embedded line break', [group(ids[0]!, ['brand\nproduct']), group(ids[1]!)]],
])('rejects a malformed or unowned bridge response: %s', (_name, value) => {
  expect(decodeMealPhotoPackageEvidence(ids, value)).toBeUndefined();
});
