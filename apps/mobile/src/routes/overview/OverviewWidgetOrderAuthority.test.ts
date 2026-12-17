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

import { overviewDragPointer } from './overviewWidgetDragPointer';
import { overviewWidgetInsertionSlots } from './overviewWidgetInsertionSlots';
import type { OverviewDragGeometry } from './overviewWidgetGridMeasurement';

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

test.each([
  [
    'subpoint grid-only native tolerance',
    { x: 0.25, y: 0.75, width: -0.25 },
    2,
  ],
  ['fractional offset observation', { offset: 0.25 }, 0],
  ['coherent fractional native scroll', { y: -0.25, contentY: -0.25 }, 0],
] as const)(
  'return to a measured grip: %s',
  (_name, measurement, samePointSlot) => {
    const host = {} as OverviewDragGeometry['host'];
    const scrollContent = {} as NonNullable<
      OverviewDragGeometry['viewport']
    >['content'];
    const geometry = (
      sample: {
        x?: number;
        y?: number;
        width?: number;
        offset?: number;
        contentY?: number;
      } = {},
    ): OverviewDragGeometry => {
      const { x = 0, y = 0, width = 0, offset = 0, contentY = 0 } = sample;
      return {
        host,
        frame: { x, y, width: 720 + width, height: 286 },
        viewport: {
          x: 0,
          y: 0,
          height: 650,
          width: 720,
          offset,
          content: scrollContent,
        },
        edgeContent: { x: 0, y: contentY, width: 720, height: 950 },
        renderedMarker: undefined,
        anchor: { x, y: y - contentY },
      };
    };
    const initial = geometry();
    const drag = {
      ...overviewDragPointer.start(331, 128),
      from: 2,
      origin: initial,
      slots: overviewWidgetInsertionSlots(
        [90, 90, 180].map(height => ({ height })),
        2,
        353,
        14,
        16,
        2,
      ),
    };
    overviewDragPointer.move(drag, 176, 35);
    expect(overviewDragPointer.dropTarget(drag, 720, initial)).toBe(0);
    overviewDragPointer.observeHome(drag, geometry(measurement));
    overviewDragPointer.observeHome(drag, initial);
    overviewDragPointer.move(drag, 331, 128);
    expect(overviewDragPointer.dropTarget(drag, 720, initial)).toBe(
      samePointSlot,
    );
  },
);
