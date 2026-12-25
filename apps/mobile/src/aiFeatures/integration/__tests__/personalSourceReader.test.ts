import type { LocalHealthEvidenceRecord } from '../../../healthEvidence/localEvidenceRepository';
import { fingerprint } from '../evidenceUtils';
import { createPersonalSourceReaders } from '../personalSourceReader';
import {
  healthObservation,
  repository,
} from '../testSupport/personalEvidenceTestSupport';

// A blood pressure reading has two sample IDs.
const samples = ['correlation', 'component'];
const record: LocalHealthEvidenceRecord = healthObservation(
  'cites-samples',
  samples,
  120,
);

function reader(present: string[], onAsk?: () => void) {
  const readPresent = jest.fn(async () => {
    onAsk?.();
    return new Set(present);
  });
  const { readSource } = createPersonalSourceReaders({
    record,
    recordFingerprint: fingerprint(record.record),
    sourceIds: samples,
    recordsById: new Map(),
    repository: repository([record]),
    externalHealthKitIds: false,
    unloadedSources: { present: new Set(samples), readPresent },
  });
  return { readSource, readPresent };
}

test('one read of a source asks once for all of its samples', async () => {
  const { readSource, readPresent } = reader(samples);
  const result = await readSource(new AbortController().signal);
  expect(result.status).toBe('available');
  expect(readPresent).toHaveBeenCalledTimes(1);
});

test('a sample that is gone is missing', async () => {
  const { readSource } = reader(['correlation']);
  const result = await readSource(new AbortController().signal);
  expect(result.status).toBe('missing');
});

test('a stopped read says nothing about the samples', async () => {
  const stop = new AbortController();
  const { readSource } = reader([], () => stop.abort());
  expect((await readSource(stop.signal)).status).toBe('unavailable');
});
