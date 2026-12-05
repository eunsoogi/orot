import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { window } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { generatedReportCopy } from '../../generatedReports/text';
import { INCOMPLETE_SUMMARY_EVIDENCE_NOTE } from '../../diseaseHypotheses/summaryPartialEvidence';
import { OMITTED_SUMMARY_CONTENT_NOTE } from '../../diseaseHypotheses/summaryPartialValidation';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openSavedGeneratedReportReferences } from '../openSavedGeneratedReportReferences';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { loadUnifiedLocalMemories } from '../unifiedSavedMemories';
import { resumeStatementMemoryAfterRead } from '../resumeStatementMemoryAfterRead';

jest.mock('../openSavedGeneratedReportReferences');
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../unifiedSavedMemories', () => ({
  ...jest.requireActual('../unifiedSavedMemories'),
  loadUnifiedLocalMemories: jest.fn(),
}));
jest.mock('../resumeStatementMemoryAfterRead', () => ({
  resumeStatementMemoryAfterRead: jest.fn(),
}));

const artifactId = 'saved-health-summary';
const current = () => true;
const original =
  'Synthetic retained passage. '.repeat(24) + 'Synthetic retained ending.';

async function bookmarked() {
  const f = await setup();
  await f.summaryStorage.append({
    ...f.saved,
    analysis: {
      ...f.saved.analysis,
      incompleteEvidence: true,
      omittedUnsupportedContent: true,
      hypotheses: [{ ...f.saved.analysis.hypotheses[0]!, summary: original }],
    },
  });
  await f.save(artifactId, {
    providerId: f.saved.providerId,
    modelId: f.saved.modelId,
    healthSummary: { summaryId: f.saved.id, window },
  });
  const pin = () =>
    f.storage.bookmarkHealthSummary({
      artifactId,
      lease: { id: 'selected', version: 0 },
      current,
    });
  expect(await pin()).toBe(true);
  // #3142: only a correction of a directly cited row makes the saved body
  // historical; a row that only falls inside the period changes nothing.
  const revise = async () => {
    await f.db.execute(
      "INSERT OR IGNORE INTO symptom_summary_sources (summary_id, record_kind, record_id) VALUES (?, 'health_observation', ?)",
      [f.saved.id, f.inside.id],
    );
    await f.db.execute(
      "UPDATE health_observations SET payload_json=json_set(payload_json,'$.value.amount',83) WHERE id=?",
      [f.inside.id],
    );
  };
  // Use the actual protected test SQLite owner, not the fixture's diagnostic decorator.
  const db = guardedNativeDatabase(f.db);
  const storage = createConversationArtifactStorage(db);
  const read = (confirm: () => Promise<boolean> = async () => true) =>
    storage.readBookmarkedHistoricalHealthSummary(artifactId, current, confirm);
  return { ...f, db, storage, pin, revise, read };
}

test.each(['current', 'historical', 'locked', 'warm locked'] as const)(
  'the mounted Memory detail reads a %s Health Summary once and keeps it on lock',
  async scenario => {
    const f = await bookmarked();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    type Native = NonNullable<ReturnType<typeof conversationExecutionNative>>;
    type Event = Parameters<Parameters<Native['subscribe']>[0]>[0];
    const listeners = new Set<(event: Event) => void>();
    const hasCurrentReference =
      scenario === 'current' || scenario === 'warm locked';
    const verify = jest
      .fn()
      .mockResolvedValue(scenario === 'current' || scenario === 'historical');
    const resume = jest.mocked(resumeStatementMemoryAfterRead);
    resume.mockClear();
    jest.mocked(conversationExecutionNative).mockReturnValue({
      bridgeAvailable: true,
      currentPhase: () => 'active',
      protectedDataAvailable: verify,
      subscribe(next: (event: Event) => void) {
        listeners.add(next);
        return () => listeners.delete(next);
      },
    } as unknown as Native);
    const strictReadStarted = jest.fn();
    let releaseStrictRead!: () => void;
    const strictReadHold = new Promise<void>(resolve => {
      releaseStrictRead = resolve;
    });
    try {
      const signal = new AbortController().signal;
      await f.storage.continuousSession(
        { providerId: 'synthetic', modelId: 'original' },
        'initial-pointer',
        '2026-11-01T00:00:00.000Z',
        signal,
      );
      await f.storage.continuousSession(
        { providerId: 'synthetic', modelId: 'different-model' },
        'replacement-session',
        '2026-11-02T00:00:00.000Z',
        signal,
      );
      if (!hasCurrentReference) {
        await f.revise();
        expect(
          await f.storage.readSavedHealthSummaryReference(artifactId, current),
        ).toBeNull();
        expect(await f.pin()).toBe(false);
      }

      jest.mocked(openSavedGeneratedReportReferences).mockResolvedValue({
        ...withUnownedBookmarkCatalogFixture(f.storage),
        async readSavedHealthSummaryReference(...args) {
          strictReadStarted();
          await strictReadHold;
          return f.storage.readSavedHealthSummaryReference(...args);
        },
      });
      // Supply the SQLite listing at the default loader seam so the route uses
      // the same maintenance admission as a regular Memory detail open.
      jest.mocked(loadUnifiedLocalMemories).mockImplementationOnce(async () =>
        (await f.storage.listSavedGeneratedReportReferences()).map(row => ({
          sourceKind: 'saved_generated_report' as const,
          id: 'generated-report:' + row.artifactId,
          artifactId: row.artifactId,
          reportKind: row.reportKind,
          text: 'Synthetic report',
          createdAt: Date.parse(row.savedAt),
        })),
      );
      const memoryId = 'generated-report:' + artifactId;
      const view = await render(<SavedMemoryDetail memoryId={memoryId} />);
      try {
        await waitFor(() => expect(strictReadStarted).toHaveBeenCalledTimes(1));
        expect(resume).not.toHaveBeenCalled();
        await act(() => releaseStrictRead());
        const historicalNotice = screen.queryByText(
          generatedReportCopy.historicalHealthSummary,
        );
        {
          const body = await screen.findByText(original);
          expect(body.props.numberOfLines).toBeUndefined();
          const ordered = [
            screen.getByRole('alert', { name: OMITTED_SUMMARY_CONTENT_NOTE }),
            screen.getByRole('alert', {
              name: INCOMPLETE_SUMMARY_EVIDENCE_NOTE,
            }),
            body,
            screen.getByTestId('saved-generated-report-origin'),
          ];
          if (historicalNotice) ordered.unshift(historicalNotice);
          // Host text order is the reader contract; native traversal is device evidence.
          expect(
            screen.getAllByText(/\S/u).filter(node => ordered.includes(node)),
          ).toEqual(ordered);
          for (const node of ordered) expect(node).toBeVisible();
          expect(screen.queryByRole('button')).toBeNull();
        }
        // A saved report is shown as saved, with no "past result" notice.
        expect(historicalNotice).toBeNull();
        expect(screen.queryByRole('link')).toBeNull();
        // Maintenance follows the current reference, not an app witness.
        expect(resume).toHaveBeenCalledTimes(hasCurrentReference ? 1 : 0);
        expect(verify).not.toHaveBeenCalled();
        const shown = screen.getByText(original);
        await act(() =>
          listeners.forEach(listener =>
            listener({ kind: 'protectedData', available: false }),
          ),
        );
        // A lock notification keeps the displayed body.
        expect(screen.getByText(original)).toBe(shown);
        expect(verify).not.toHaveBeenCalled();
      } finally {
        releaseStrictRead();
        await view.unmount();
      }
    } finally {
      AppState.currentState = previous;
      f.close();
    }
  },
);

test.each([
  'unattested',
  'denied',
  'deleted-source',
  'deleted-session',
  'hidden-session',
  'rewritten',
  'changed-pin',
] as const)('historical Memory requires positive proof: %s', async scenario => {
  const f = await bookmarked();
  try {
    if (scenario === 'unattested') {
      await f.db.execute('DELETE FROM standalone_summary_body_receipts');
    }
    await f.revise();
    if (scenario === 'deleted-source')
      await f.repository.delete('health_observation', f.inside.id);
    if (scenario === 'deleted-session')
      await f.storage.deleteSession('selected');
    if (scenario === 'hidden-session') await f.storage.hideSession('selected');
    if (scenario === 'rewritten')
      await f.db.execute(
        "UPDATE symptom_summary_runs SET result_json=json_set(result_json,'$.analysis.hypotheses[0].summary','replacement') WHERE id=?",
        [f.saved.id],
      );
    if (scenario === 'changed-pin')
      await f.db.execute('UPDATE saved_health_summary_refs SET revision=?', [
        'synthetic-other-revision',
      ]);
    const confirm = jest.fn().mockResolvedValue(scenario !== 'denied');
    expect(await f.read(confirm)).toBeNull();
    expect(confirm).toHaveBeenCalledTimes(scenario === 'denied' ? 1 : 0);
  } finally {
    f.close();
  }
});

test('source loss during the native protection check withdraws the body on the next read', async () => {
  const f = await bookmarked();
  try {
    await f.revise();
    // The read shows what it read; the committed deletion is announced and
    // an open display reads again, which finds nothing. No re-read here.
    const result = await f.read(async () => {
      await f.repository.delete('health_observation', f.inside.id);
      return true;
    });
    expect(result).not.toBeNull();
    expect(await f.read(async () => true)).toBeNull();
  } finally {
    f.close();
  }
});
