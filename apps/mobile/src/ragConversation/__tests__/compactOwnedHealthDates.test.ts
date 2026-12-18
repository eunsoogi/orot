import { compactRoutedHealthEvidence } from '../compactRoutedHealthEvidence';
import { record } from '../testSupport/structuredPossibilityReportFixture';

const window = {
  fromInclusive: '2026-09-05T00:00:00Z',
  toExclusive: '2026-09-08T00:00:00Z',
  timeZone: 'UTC',
};
const times = [5, 6, 7].map(day => `2026-09-0${day}T10:00:00.000Z`);
const equal = times.map((at, i) => ({
  date: at.slice(0, 10),
  firstAt: at,
  lastAt: at,
  sampleCount: i + 1,
  mean: 60 + i,
}));
const unequal = equal.map((row, i) =>
  i === 1 ? { ...row, lastAt: '2026-09-06T11:00:00.000Z' } : row,
);

type Day = Omit<(typeof equal)[number], 'firstAt' | 'lastAt'> & {
  firstAt: string | null;
  lastAt: string | null;
};

function fixture(days: Day[]) {
  const fact = {
    topic: 'measurements',
    period: window,
    quantities: [{ concept: 'heart_rate', unit: 'count/min', days }],
  };
  const full = 'health_context: ' + JSON.stringify(fact);
  const item = { ...record, content: full };
  const row = { ...item };
  const wire = [row];
  const project = (owned: boolean, share: boolean) =>
    compactRoutedHealthEvidence(
      wire,
      [item],
      candidate => owned && candidate === item,
      false,
      share,
    );
  return { fact, wire, project };
}

function capture(wire: unknown) {
  expect(Array.isArray(wire)).toBe(true);
  const [row] = wire as Array<{
    evidenceId: string;
    evidenceRevision: string;
    content: {
      health_context: {
        quantities: {
          days: {
            shared: Record<string, unknown>;
            columns: string[];
            rows: unknown[][];
            sameColumns?: Record<string, string>;
          };
        }[];
      };
    };
  }>;
  if (!row) throw Error('missing source');
  return { row, table: row.content.health_context.quantities[0]!.days };
}

test.each([true, false])(
  'date-column packing is exact and only removes all equal timestamps: %s',
  canShare => {
    const { fact, project } = fixture(canShare ? equal : unequal);
    const { row, table } = capture(project(true, true));
    expect(row.evidenceId).toBe(record.evidenceId);
    expect(row.evidenceRevision).toBe(record.evidenceRevision);
    expect(table.sameColumns).toEqual(
      canShare ? { lastAt: 'firstAt' } : undefined,
    );
    expect(table.columns.includes('lastAt')).toBe(!canShare);
    const reconstructed = table.rows.map(cells => {
      const result = {
        ...table.shared,
        ...Object.fromEntries(table.columns.map((name, i) => [name, cells[i]])),
      };
      for (const [name, src] of Object.entries(table.sameColumns ?? {}))
        result[name] = result[src];
      return result;
    });
    expect({
      ...row.content.health_context,
      quantities: row.content.health_context.quantities.map(series => ({
        ...series,
        days: reconstructed,
      })),
    }).toEqual(fact);
  },
);

test('unowned rows and admitted legacy projection cannot acquire the column alias', () => {
  const { wire, project } = fixture(equal);
  expect(project(false, true)).toBe(wire);
  expect(capture(project(true, false)).table.sameColumns).toBeUndefined();
});

test('nullable cells never imply timestamp equality and stay distinct from exact strings', () => {
  const days = equal.map((row, index) =>
    index === 1 ? { ...row, firstAt: null, lastAt: null } : row,
  );
  const { project } = fixture(days);
  const { table } = capture(project(true, true));
  expect(table.sameColumns).toBeUndefined();
  const at = table.columns.indexOf('lastAt');
  expect(at).toBeGreaterThanOrEqual(0);
  expect(table.rows.map(row => row[at])).toEqual([times[0], null, times[2]]);
});
