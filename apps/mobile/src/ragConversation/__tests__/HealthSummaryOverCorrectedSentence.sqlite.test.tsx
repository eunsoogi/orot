import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/unlockedDevice';
import { render, screen } from '@testing-library/react-native';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { restoreHealthSummary } from '../../aiFeatures/integration/restoreHealthSummary';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import type { Fixture } from '../../storage/testSupport/closingReasons';
import { editRecord } from '../../storage/testSupport/closingReasonsThroughReports';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import {
  correctSentence,
  saveRecording,
  sentenceData,
  sentenceSource,
} from '../../storage/testSupport/correctedSentences';
import { HealthSummaryCard } from '../HealthSummaryCard';

const changedSource = '원본이 변경된 이전 요약';

/** A saved Health Record Summary of a period, over one sentence and one record. */
async function savedSummary(f: Fixture) {
  await saveRecording(f);
  const [period] = f.saved.sources;
  if (!period || !('scope' in period)) throw new Error('Expected a period.');
  const sentence = await sentenceSource(f);
  await f.summaryStorage.append({
    ...f.saved,
    id: 'over-sentence',
    sources: [period, sentence, f.personal],
  });
  return { summaryId: 'over-sentence', window: period.scope.window };
}
const card = async (
  f: Fixture,
  reference: Awaited<ReturnType<typeof savedSummary>>,
) => {
  const result = await restoreHealthSummary({
    reference,
    storage: f.summaryStorage,
    registry: new LocalEvidenceReferenceRegistry(),
    data: Object.assign(sentenceData(f.db), { readHealthContext: f.read }),
  });
  if (!result) throw new Error('The saved summary did not open.');
  return (
    <HealthSummaryCard
      result={result}
      testIDPrefix="summary"
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />
  );
};

/** What the screen shows after the change, and before it. */
async function shownAfter(change: (f: Fixture) => Promise<unknown>) {
  const f = await setup();
  try {
    const reference = await savedSummary(f);
    const view = await render(await card(f, reference));
    expect(screen.queryByText(changedSource)).toBeNull();
    await change(f);
    await view.rerender(await card(f, reference));
    return view;
  } finally {
    f.close();
  }
}

test('a corrected sentence shows the same screen as an edited record', async () => {
  const edited = await shownAfter(editRecord);
  expect(screen.getByText(changedSource)).toBeTruthy();
  const expected = JSON.stringify(edited.toJSON());
  await edited.unmount();
  const corrected = await shownAfter(f => correctSentence(f));
  expect(JSON.stringify(corrected.toJSON())).toBe(expected);
});

test('the shown summary does not change when the app is left, locked or opened again', async () => {
  const enter = installReportAppState();
  const view = await shownAfter(f => correctSentence(f));
  const shown = JSON.stringify(view.toJSON());
  for (const state of [
    'inactive',
    'background',
    'inactive',
    'active',
  ] as const) {
    await enter(state);
    expect(JSON.stringify(view.toJSON())).toBe(shown);
  }
});
