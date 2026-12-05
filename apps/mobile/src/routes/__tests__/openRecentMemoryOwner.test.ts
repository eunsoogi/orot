import { bindCatalogRowOwner } from '../../generatedReports/catalogRowOwner';
import { openRecentRecord } from '../openRecentRecord';

// A memory opened from the recent feed carries the database that listed it,
// so its detail never reads another database's memory with the same ID.
test.each([true, false])(
  'a recent memory passes its listing owner (reprove=%s)',
  async reprove => {
    let current = true;
    const material = {
      key: 'memory:shared',
      id: 'shared',
      origin: 'memory',
      createdAt: '2030-01-01T00:00:00.000Z',
    } as const;
    bindCatalogRowOwner(material, () => current);
    const onOpenMemory = jest.fn();
    const reports = {
      isRouteCurrent: () => true,
      open: (row: typeof material, select: (row: typeof material) => void) =>
        select(row),
    };
    await openRecentRecord(
      { material } as never,
      { onOpenMemory } as never,
      reports as never,
      {} as never,
      reprove ? async () => true : undefined,
    );
    expect(onOpenMemory).toHaveBeenCalledWith('shared', expect.any(Function));
    current = false;
    expect(onOpenMemory.mock.calls[0][1]()).toBe(false);
  },
);
