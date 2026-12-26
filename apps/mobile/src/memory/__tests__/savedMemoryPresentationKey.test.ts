import { renderHook } from '@testing-library/react-native';
import type { ReadySavedMemoryRead } from '../savedMemoryReadOwnership';
import { bindSavedMemoryDatabase } from '../savedMemoryReturn';
import { unifySavedMemories } from '../unifiedSavedMemories';
import { useSavedMemoryPresentationKey } from '../useSavedMemoryPresentationKey';

const note = {
  id: 'conversation-local-memory:synthetic',
  kind: 'note' as const,
  title: 'Synthetic note',
  details: 'Synthetic details',
  effectiveDate: { status: 'unknown' as const },
  recordedAt: '2026-01-01T00:00:00Z',
  provenance: { origin: 'user_reported' as const },
  reviewState: { status: 'unreviewed' as const },
};
const load = async () => [];

function read(record: typeof note, lost: boolean) {
  const rows = unifySavedMemories([], [record], new Set(lost ? [note.id] : []));
  bindSavedMemoryDatabase(rows, () => true);
  return { rows, load } as unknown as ReadySavedMemoryRead;
}

test('a note that AI loses keeps its mounted detail, and a changed note does not', async () => {
  const { result, rerender } = await renderHook(
    (value: ReadySavedMemoryRead) =>
      useSavedMemoryPresentationKey(value, value.rows[0], undefined),
    { initialProps: read(note, false) },
  );
  const first = result.current;
  const lost = read(note, true);
  expect(lost.rows[0]).toMatchObject({ notReused: true });
  await rerender(lost);
  expect(result.current).toBe(first);
  await rerender(read({ ...note, details: 'Corrected' }, true));
  expect(result.current).not.toBe(first);
});
