import { createRecordRepository } from '@orot/storage';
import { openMigratedMemoryDatabase } from '../../../test-support/withMigratedDatabase';
import {
  captureOverviewWidgetOrder,
  commitOverviewWidgetMove,
} from './commitOverviewWidgetMove';
import {
  loadOverviewWidgetSelection,
  saveOverviewWidgetSelection,
} from './metricSelection';

const choices = ['sleep', 'steps', 'bodyMass'] as const;
const baseline = ['sleep', 'possibilities', 'steps', 'bodyMass'] as const;

test.each(['noop', 'retired', 'same-order-new-write'] as const)(
  'does not replace the preference after %s',
  async mode => {
    const db = await openMigratedMemoryDatabase();
    const repository = createRecordRepository(db.database);
    try {
      await saveOverviewWidgetSelection(
        repository,
        baseline,
        () => '2035-01-01T00:00:00Z',
      );
      const before = await captureOverviewWidgetOrder(repository);
      if (mode === 'same-order-new-write')
        await saveOverviewWidgetSelection(
          repository,
          baseline,
          () => '2035-01-01T00:01:00Z',
        );
      const current = await captureOverviewWidgetOrder(repository);
      const commit = commitOverviewWidgetMove(
        repository,
        choices,
        0,
        mode === 'noop' ? 0 : 2,
        () => mode !== 'retired',
        before,
      );
      if (mode === 'same-order-new-write')
        await expect(commit).rejects.toThrow('changed before drop');
      else await expect(commit).resolves.toBe(false);
      expect(await captureOverviewWidgetOrder(repository)).toEqual(current);
      expect(await loadOverviewWidgetSelection(repository)).toEqual(baseline);
    } finally {
      db.close();
    }
  },
);
