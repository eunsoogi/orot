import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { taggedVisitPeriodTool } from '../taggedVisitPeriodTool';

test('Apple Visit keeps the shared numeric contract through its tagged period and replay parser', () => {
  const read = jest.fn(async () => {
    throw new Error('Parsing cannot read protected data');
  });
  const canonical = createHealthContextTool(
    read,
    new LocalEvidenceReferenceRegistry(),
    'visit',
  );
  const tool = taggedVisitPeriodTool(canonical, true)!;
  const cloud = taggedVisitPeriodTool(canonical)!;
  expect(JSON.stringify(tool.inputSchema)).not.toContain('pattern');
  expect(JSON.stringify(cloud.inputSchema)).toContain('pattern');
  expect(cloud.inputSchema).toHaveProperty(
    'properties.numeric',
    canonical.inputSchema.properties &&
      (canonical.inputSchema.properties as Record<string, unknown>).numeric,
  );
  expect(tool.inputSchema).toMatchObject({
    properties: {
      numeric: {
        type: 'object',
        additionalProperties: false,
        properties: {
          comparison: { required: ['before', 'after'] },
          threshold: {
            required: ['concept', 'unit', 'operator', 'value'],
            properties: { operator: { enum: ['gt', 'gte', 'lt', 'lte'] } },
          },
        },
      },
    },
  });
  for (const malformed of [
    'not requested',
    {},
    { threshold: { operator: 'other' } },
  ])
    expect(tool.parseInput({ numeric: malformed })).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
  const numeric =
    'diff:2025-01-01,2025-01-08,2025-01-09,2025-01-16;count:step_count,count,gte,1000';
  const parsed = tool.parseInput({
    period: {
      mode: 'explicit',
      window: {
        fromInclusive: '2025-01-01T00:00+09:00',
        toExclusive: '2025-01-17T00:00:00+09:00',
        timeZone: 'Asia/Seoul',
      },
    },
    numeric,
  });
  expect(parsed).toMatchObject({
    period: {
      mode: 'explicit',
      window: { fromInclusive: '2025-01-01T00:00:00+09:00' },
    },
    numeric: {
      comparison: {
        after: { fromDate: '2025-01-09', toDateExclusive: '2025-01-16' },
      },
      threshold: { value: 1000 },
    },
  });
  expect(tool.parseInput(parsed)).toEqual(parsed);
  expect(cloud.parseInput(parsed)).toEqual(parsed);
  expect(tool.parseInput({ numeric })).toMatchObject({
    numeric: parsed?.numeric,
  });
  expect(
    tool.parseInput({
      numeric: 'diff:2025-01-01,2025-01-10,2025-01-09,2025-01-16',
    }),
  ).toBeUndefined();
  expect(read).not.toHaveBeenCalled();
});
