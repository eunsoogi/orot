import { openPhotoAnalysis } from '../testSupport/conversationPhotoAnalysisFixture';
import { firstJPEG } from '../testSupport/conversationPhotoAnalysisFixture';
import {
  clinicalClaims,
  visibleDescriptions,
} from '../testSupport/visibleFeatureCorpus';
import type { PhotoObservation } from '../conversationImageObservations';

/** Run replies through the shared photo step, three images per bundle, and
 * return the descriptions it kept. Every feature uses this same step. */
async function kept(replies: readonly string[]) {
  const result: string[] = [];
  for (let i = 0; i < replies.length; i += 3) {
    const batch = replies.slice(i, i + 3);
    const f = await openPhotoAnalysis({ reply: () => JSON.stringify(batch) });
    try {
      await f.approve();
      await f.add('1', Array(batch.length).fill(firstJPEG));
      await f.run({
        target: { kind: 'daily_report', mode: 'new' },
        budget: { images: 3, characters: 480 },
      });
      const observations = (f.generate.mock.calls[0]?.[0] ??
        []) as readonly PhotoObservation[];
      result.push(...observations.map(item => item.visualObservation));
    } finally {
      f.close();
    }
  }
  return result;
}

test('every ordinary visible description survives the shared photo step', async () => {
  expect(await kept(visibleDescriptions)).toEqual(visibleDescriptions);
});

test('no clinical claim survives the shared photo step', async () => {
  expect(await kept(clinicalClaims)).toEqual([]);
});
