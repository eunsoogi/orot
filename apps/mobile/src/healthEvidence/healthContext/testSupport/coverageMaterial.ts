import type { SqlDatabase } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { LocalEvidenceReferenceRegistry } from '../../../aiFeatures/integration/evidenceRegistry';
import { materialValues } from '../../../aiFeatures/integration/materialValues';
import { createHealthContextTool } from '../../../conversationTools/healthContextTool';
import { createHealthContextReader } from '../reader';
import { HEALTH_CONTEXT_TOPICS, type HealthContextTopic } from '../types';
import {
  coverageWindow,
  seedCoverageRecords,
  type CoverageSize,
} from './coverageRecords';

export interface NamedCoverage {
  readonly firstDate?: string;
  readonly lastDate?: string;
  readonly datesWithoutRecords?: readonly string[] | string;
  readonly datesWithEntry?: readonly string[] | string;
  readonly otherDates?: string;
}
export type Counted = Readonly<
  Record<string, unknown> & {
    recordedDays: number;
    missingCalendarDays: number;
    recordCoverage: NamedCoverage;
    meanCovers: string;
  }
>;
/** The typed values behind one topic of the material for a model. */
export type CoverageMaterial = Readonly<{
  calendarDays: number;
  quantities: readonly (Counted & {
    concept: string;
    comparison: Readonly<Record<string, unknown>>;
  })[];
  sleep: Counted;
  symptoms: Counted;
  medications: readonly Readonly<Record<string, unknown>>[];
  statisticSemantics?: Readonly<Record<string, string>>;
  limitations: readonly string[];
}>;
export const parseMaterial = (content: string): CoverageMaterial =>
  JSON.parse(materialValues(content).slice('health_context: '.length));

/** Read every topic through the tool that the app gives to a model. */
export function readCoverageMaterial(
  size: CoverageSize,
  {
    feature = 'rag',
    seed,
    numeric,
  }: {
    feature?: 'rag' | 'visit' | 'disease';
    seed?: (database: SqlDatabase) => Promise<void>;
    numeric?: string;
  } = {},
) {
  return withMigratedDatabase(async ({ database }) => {
    await seedCoverageRecords(database, size);
    await seed?.(database);
    const registry = new LocalEvidenceReferenceRegistry();
    const tool = createHealthContextTool(
      createHealthContextReader(database),
      registry,
      feature,
      false,
      async () => coverageWindow(size),
    );
    const batch = await tool.search({
      input: tool.parseInput({
        topics: [...HEALTH_CONTEXT_TOPICS],
        ...(numeric && { numeric }),
      })!,
      operationRunId: 'synthetic-coverage',
      operationKey: 'synthetic-coverage',
      allowedScope: { sourceKinds: ['personal_record'] },
      resultLimit: 8,
      maxPayloadBytes: 64 * 1024,
      signal: new AbortController().signal,
    });
    if ('status' in batch) throw new Error('Expected local period evidence.');
    const topics = Object.fromEntries(
      HEALTH_CONTEXT_TOPICS.map((topic, index) => [
        topic,
        parseMaterial(batch.items[index]!.content),
      ]),
    ) as Record<HealthContextTopic, CoverageMaterial>;
    return { batch, topics, registry };
  });
}
