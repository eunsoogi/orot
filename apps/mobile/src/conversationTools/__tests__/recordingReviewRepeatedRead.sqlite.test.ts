import { withRecordings } from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import {
  call,
  candidates,
  extract,
  scripted,
  transcriptRead,
} from '../testSupport/recordingReviewFixtures';

test.each([
  ['the same transcript read', () => 'selected'],
  ['another search of the same transcript each time', (n: number) => `${n}`],
])('recording candidates stop reading after %s', (_name, query) =>
  withRecordings(async data => {
    // This model would ask 100 times. Only the shared progress rule ends it.
    const model = scripted((request, index) =>
      index < 100 && request.tools?.length
        ? call(transcriptRead, query(index), `read-${index}`)
        : candidates('Synthetic'),
    );
    const { result } = extract(data, model.provider);
    await expect(result).resolves.toMatchObject([{ kind: 'plan' }]);
    expect(model.requests).toHaveLength(3);
  }),
);
