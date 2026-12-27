import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { putCoverageRecords } from '../../../healthEvidence/healthContext/testSupport/coverageRecords';
import { materialSizes } from '../testSupport/materialSizes';
import { putMedicationRecords } from '../testSupport/medicationRecords';

type Sizes = Awaited<ReturnType<typeof materialSizes>>;

/** The sizes of the same records with stored times, units and codes, measured
 * before the material was worded. A request that fitted then must still fit. */
const beforeWords: readonly [
  size: 'short' | 'dense',
  medications: boolean,
  sizes: Sizes,
][] = [
  [
    'short',
    false,
    {
      material: 4184,
      possibilityFromAtAGlance: 3941,
      conversation: 4534,
      visitLookup: 4340,
      visitAnswer: 4205,
      voiceOfAllTopics: 7350,
      voiceOfLargestTopic: 2190,
    },
  ],
  [
    'short',
    true,
    {
      material: 5646,
      possibilityFromAtAGlance: 5403,
      conversation: 6063,
      visitLookup: 5802,
      visitAnswer: 5667,
      voiceOfAllTopics: 9755,
      voiceOfLargestTopic: 2995,
    },
  ],
  [
    'dense',
    false,
    {
      material: 7778,
      possibilityFromAtAGlance: 7535,
      conversation: 7354,
      visitLookup: 6523,
      visitAnswer: 6388,
      voiceOfAllTopics: 12966,
      voiceOfLargestTopic: 4744,
    },
  ],
  [
    'dense',
    true,
    {
      material: 9240,
      possibilityFromAtAGlance: 8997,
      conversation: 8738,
      visitLookup: 7985,
      visitAnswer: 7850,
      voiceOfAllTopics: 15371,
      voiceOfLargestTopic: 4744,
    },
  ],
];
const limits = [4096, 8192];
const largestGrowth = 1.06;

test.each(beforeWords)(
  'the worded material of a %s record set (medications: %s) fits where the stored form fitted',
  (size, medications, before) =>
    withMigratedDatabase(async ({ database }) => {
      const records = createRecordRepository(database);
      await putCoverageRecords(records, size);
      if (medications) await putMedicationRecords(records);
      const now = await materialSizes(database, size);
      for (const [row, stored] of Object.entries(before)) {
        const worded = now[row as keyof Sizes];
        const fits = (amount: number) =>
          limits.filter(limit => amount <= limit);
        expect([row, fits(worded)]).toEqual([
          row,
          expect.arrayContaining(fits(stored)),
        ]);
        expect([row, worded / stored > largestGrowth]).toEqual([row, false]);
      }
    }),
);
