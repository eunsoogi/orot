import {
  join,
  mkdtempSync,
  rmSync,
  tmpdir,
} from '../../../../../../packages/storage/__tests__/sourceEvidenceTestSupport';
import { setup } from '../../../storage/testSupport/conversationHistoryDisplayFixture';
import type { Results } from './refusedReferences';
import {
  withReviewMemory,
  wording,
  type QuestionKind,
  type ReviewMemoryScene,
} from './reviewMemoryScene';

/** A visit whose review shares one database file with the AI results, as in the
 * app. `prepare` stores results before the visit exists. */
export async function withReviewOverResults(
  run: (
    scene: ReviewMemoryScene,
    results: Results,
    path: string,
  ) => Promise<void>,
  {
    kind = 'excerpt',
    prepare,
  }: {
    kind?: QuestionKind;
    prepare?: (results: Results) => Promise<unknown>;
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'review-over-results-'));
  const path = join(directory, 'records.sqlite');
  const results = await setup(path);
  try {
    await prepare?.(results);
    await withReviewMemory(kind, scene => run(scene, results, path), path);
  } finally {
    results.close();
    rmSync(directory, { recursive: true, force: true });
  }
}

/** Save a second question that rests on `cited`. Its excerpt stays, so only that
 * reference can go out of use. */
export async function saveSecondQuestion(
  s: ReviewMemoryScene,
  cited: object = {},
) {
  const { ids = [], ...sources } = cited as { ids?: string[] };
  await s.put({
    ...{ id: 'second', position: 2, questionText: wording(2) },
    ...{ evidenceSpanIds: ['source-b-span'], ...sources },
    ...s.over('source-b', ...ids),
  });
  return s.save(await s.reopen());
}
