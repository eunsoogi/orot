import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { recording } from '../../aiFeatures/integration/testSupport/dailyReportTranscriptFixture';
import { createMedicalDocumentExamDateService } from '../../medicalDocuments/medicalDocumentExamDateService';
import {
  dailyConnect,
  dailyCreate,
  dailyDayChangeFixture,
} from './testSupport/dailyDayChangeFixture';

const waiting = '오늘 기록이 아직 없어요. 기록이 생기면 분석할 수 있어요.';
const needed = '분석하려면 앱에 저장된 건강 기록이 필요해요.';
const imported = {
  effectiveAt: '2035-01-01T00:00:00.000Z',
  recordedAt: '2034-12-20T01:00:00.000Z',
  ingestedAt: '2034-12-20T01:00:00.000Z',
  reviewState: { status: 'unreviewed' as const },
};
const document = {
  ...imported,
  id: 'synthetic-document',
  sourceKind: 'medical_document' as const,
  provenance: { origin: 'user_reported' as const, sourceRecordIds: [] },
};
type Fixture = Awaited<ReturnType<typeof dailyDayChangeFixture>>;

async function openWith(save: (f: Fixture) => Promise<unknown>) {
  const f = await dailyDayChangeFixture({
    zone: 'UTC',
    day: '2035-01-01',
    now: '2035-01-01T12:00:00.000Z',
  });
  await save(f);
  await f.open();
  await waitFor(() => expect(f.check).toHaveBeenCalled());
  await act(async () => {
    await f.check.mock.results.at(-1)!.value;
  });
  return f;
}

test('moving the exam date of the only document of today away ends the analysis', async () => {
  const f = await openWith(async ({ repository }) => {
    await repository.put('source_record', document);
    await repository.put('evidence_span', {
      ...imported,
      id: 'synthetic-excerpt',
      sourceRecordId: document.id,
      provenance: { origin: 'user_reported', sourceRecordIds: [document.id] },
      text: '합성 발췌',
      locator: { kind: 'text_range', startOffset: 0, endOffset: 5 },
    });
  });
  try {
    expect(screen.getByTestId(dailyCreate)).toBeEnabled();
    const setExamDate = createMedicalDocumentExamDateService(
      async () => f.repository,
    );
    await act(async () => {
      await setExamDate(document.id, '2034-11-01', 'UTC');
    });
    expect(await screen.findByText(waiting)).toBeVisible();
    expect(screen.getByTestId(dailyCreate)).toBeDisabled();
    await fireEvent.press(screen.getByTestId(dailyCreate));
    expect(f.services.sendRagMessage).not.toHaveBeenCalled();
    // Moving it back makes the day analyzable again.
    await act(async () => {
      await setExamDate(document.id, '2035-01-01', 'UTC');
    });
    await waitFor(() => expect(screen.getByTestId(dailyCreate)).toBeEnabled());
    expect(screen.queryByText(waiting)).toBeNull();
  } finally {
    await f.close();
  }
});

test.each([
  [
    'a recording without a transcript',
    recording('synthetic-recording', '2035-01-01T09:00:00.000Z'),
  ],
  ['a document without readable text', document],
] as const)(
  'only %s today is not a day without records',
  async (_name, source) => {
    const f = await openWith(({ repository }) =>
      repository.put('source_record', source),
    );
    try {
      expect(await f.check.mock.results.at(-1)!.value).toBeUndefined();
      expect(screen.queryByText(waiting)).toBeNull();
      expect(screen.queryByText(needed)).toBeNull();
      expect(screen.queryByTestId(dailyConnect)).toBeNull();
      expect(screen.getByTestId(dailyCreate)).toBeEnabled();
    } finally {
      await f.close();
    }
  },
);
