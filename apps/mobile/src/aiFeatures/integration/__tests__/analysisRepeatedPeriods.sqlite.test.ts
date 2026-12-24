import type { EvidenceSearchTool } from '@orot/agent-runtime';
import {
  periodWindow,
  visitHealthFixture,
} from '../../../agent/visitQuestions/testSupport/healthContextFixture';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';

const window = (from: number) => ({
  fromInclusive: new Date(from).toISOString(),
  toExclusive: new Date(from + 86_400_000).toISOString(),
  timeZone: 'UTC',
});
const emptyDay = (read: number) =>
  window(Date.UTC(2025, 0, 1) + read * 86_400_000);

async function withPeriodTool(
  check: (tool: EvidenceSearchTool) => Promise<void>,
) {
  const fixture = await visitHealthFixture();
  try {
    await check(
      createHealthContextTool(
        fixture.read,
        new LocalEvidenceReferenceRegistry(),
      ),
    );
  } finally {
    fixture.close();
  }
}

test('the period reader states when another period adds nothing', () =>
  withPeriodTool(async tool => {
    const search = async (
      value: ReturnType<typeof window>,
      operationRunId = 'synthetic-run',
    ) => {
      const batch = await tool.search({
        operationRunId,
        operationKey: 'tool-1',
        input: { window: value, topics: ['measurements'] },
        allowedScope: { sourceKinds: ['personal_record'] },
        resultLimit: 8,
        maxPayloadBytes: 64 * 1024,
        signal: new AbortController().signal,
      });
      if ('status' in batch) throw new Error('Unexpected consent request.');
      expect(batch.items).toHaveLength(1);
      return batch.coverage.map(row => row.noNewFindings);
    };
    expect(await search(emptyDay(1))).toEqual([undefined]);
    expect(await search(emptyDay(2))).toEqual([true]);
    expect(await search(periodWindow)).toEqual([undefined]);
    expect(await search(periodWindow)).toEqual([true]);
    // Another run starts without the findings of this one.
    expect(await search(periodWindow, 'another-run')).toEqual([undefined]);
  }));
