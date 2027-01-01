import '../../../../test-support/mocks/deviceKeychain';
import {
  answersBefore,
  closingReasonNames,
} from '../../../storage/testSupport/closedAnswers';
import {
  readColdGeneratedSnapshot,
  type ColdLinkedSource,
} from '../coldGeneratedSnapshot';
import { closedAnswerData } from '../testSupport/closedAnswerRoutes';

const { signal } = new AbortController();

/** The registry reads each source this way when the app restores a request,
 * and again before each request to the model. */
test.each(closingReasonNames)(
  'the source of a restored request is read for a model: %s',
  async reason => {
    const f = await answersBefore(reason);
    try {
      const data = closedAnswerData(f);
      const read = async (id: string) =>
        readColdGeneratedSnapshot(
          { kind: 'generated_conversation', id } as ColdLinkedSource,
          data,
          signal,
        );
      expect(await read('own')).not.toBeNull();
      await f.closeNow();
      expect(await read('own').catch(() => null)).toBeNull();
      expect(await read('far')).not.toBeNull();
    } finally {
      f.close();
    }
  },
);

test('restored research is read for a model', async () => {
  const f = await answersBefore(
    'cited research built on an answer of a deleted conversation',
  );
  try {
    const read = () =>
      readColdGeneratedSnapshot(
        { kind: 'generated_research', id: 'research-1' } as ColdLinkedSource,
        closedAnswerData(f),
        signal,
      );
    expect(await read()).not.toBeNull();
    await f.closeNow();
    expect(await read()).toBeNull();
  } finally {
    f.close();
  }
});
