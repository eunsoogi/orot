import { protectedData } from '../../../../test-support/mocks/unlockedDevice';
import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceRepository';
import type { EvidenceSourceReadResult } from '../evidenceSourceDocument';
import type { AiFeatureLocalData } from '../localData';
import {
  openAnswerRecords,
  openAnswerResult,
  readForDisplay,
} from '../openAnswerSource';

const { signal } = new AbortController();
const used = {
  kind: 'health_observation',
  record: { id: 'synthetic' },
} as LocalHealthEvidenceRecord;

/** Opens the record of an answer; `read` gives what the database has now. */
const openRecord = (read: () => unknown) =>
  openAnswerRecords({
    repository: { readRecord: async () => read() },
  } as unknown as Pick<AiFeatureLocalData, 'repository'>)([used])(signal);

test.each([
  ['missing', null],
  ['changed', { id: 'synthetic', edited: true }],
  ['available', used.record],
])(
  'a lock during the read hides that the record of an answer is %s',
  async (status, record) => {
    expect(await openRecord(() => record)).toMatchObject({ status });
    expect(
      await openRecord(() => {
        protectedData.available = false;
        return record;
      }),
    ).toEqual({ status: 'unavailable' });
  },
);

test.each(['missing', 'changed'] as const)(
  'a lock during the read hides that an earlier AI answer is %s',
  async status => {
    const read = (locks: boolean) =>
      openAnswerResult(async () => {
        if (locks) protectedData.available = false;
        return { status };
      }, {})(signal);
    expect(await read(false)).toEqual({ status });
    expect(await read(true)).toEqual({ status: 'unavailable' });
  },
);

test.each(['missing', 'changed'] as const)(
  'a lock during any read for display hides %s',
  async status => {
    const result: EvidenceSourceReadResult = { status };
    const read = readForDisplay(async () => {
      protectedData.available = false;
      return result;
    });
    expect(await read(signal)).toEqual({ status: 'unavailable' });
  },
);

test('a read that a lock makes fail is unavailable, and any other failure stays one', async () => {
  const read = (locks: boolean) =>
    readForDisplay(async () => {
      if (locks) protectedData.available = false;
      throw new Error('Synthetic failure.');
    })(signal);
  await expect(read(false)).rejects.toThrow('Synthetic failure.');
  await expect(read(true)).resolves.toEqual({ status: 'unavailable' });
});
