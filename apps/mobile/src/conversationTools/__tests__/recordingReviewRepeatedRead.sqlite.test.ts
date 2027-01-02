import { withRecordings } from '../../aiFeatures/integration/testSupport/selectedRecordingSqliteFixture';
import {
  call,
  candidates,
  extract,
  scripted,
  transcriptRead,
} from '../testSupport/recordingReviewFixtures';

test.each([
  [
    'the same normalized transcript read',
    (n: number) => (n === 1 ? ' selected ' : 'selected'),
    2,
  ],
  [
    'another transcript scope after an unchanged read',
    (n: number) => (n === 2 ? 'another search' : 'selected'),
    3,
  ],
] as const)('recording candidates settle after %s', (_name, query, physical) =>
  withRecordings(async data => {
    // This model would ask 100 times. An exact checked unchanged scope is
    // reused, even after the model has checked another distinct scope.
    const read = jest.spyOn(data, 'readCandidates');
    const model = scripted((request, index) =>
      index < 100 && request.tools?.length
        ? call(transcriptRead, query(index), `read-${index}`)
        : candidates('Synthetic'),
    );
    const { result } = extract(data, model.provider);
    await expect(result).resolves.toMatchObject([{ kind: 'plan' }]);
    expect(read).toHaveBeenCalledTimes(physical);
    expect(model.requests).toHaveLength(physical + 2);
    expect(model.requests.at(-1)?.tools ?? []).toEqual([]);
    expect(model.requests.at(-1)?.messages).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          role: 'tool',
          toolCallId: `read-${physical}`,
          result: {
            status: 'unchanged',
            reason: 'The checked evidence and coverage did not advance.',
            reused: true,
          },
        }),
      ]),
    );
  }),
);
