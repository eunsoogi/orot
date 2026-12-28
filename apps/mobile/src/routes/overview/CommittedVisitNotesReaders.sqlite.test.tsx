import '../../../test-support/mocks/conversationExecution';
import '../../generatedReports/testSupport/mockReportReader';
import { act, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  expectLinesInOrder,
  photoNotice,
} from '../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';
import {
  a,
  b,
  c,
  allNotes,
  retainedNotes,
  bOnly,
  orderedRows,
  seed,
  showNotes,
} from '../../aiFeatures/integration/testSupport/committedVisitNoteFixture';

import { savedVisitNotesReaderFixture } from './testSupport/savedVisitNotesReaderFixture';

describe.each([
  ['Records', 'Records'],
  ['Overview saved view', 'Overview'],
] as const)('%s', (_place, place) => {
  const fixture = savedVisitNotesReaderFixture(place, 'sleep');

  test('a real saved-list commit rereads only the remaining stored notes while the read-only view stays mounted', async () => {
    const { f, lifecycle, prepare } = fixture;
    const before = await seed(f);
    await fixture.open();
    await screen.findByText(b);
    expectLinesInOrder([a, b, c, ...allNotes]);
    showNotes(allNotes);
    await act(async () => {
      const result = await f.save({
        questions: [before[0]!, before[2]!].map(row => ({
          identity: { id: row.id },
          kind: 'clarification',
          questionText: row.questionText,
          rationale: row.rationale!,
          priority: row.priority,
          citations: [],
        })),
      });
      expect(result.questions.map(row => row.id)).toEqual([
        'question-a',
        'question-c',
      ]);
      expect(result.refused).toEqual([]);
    });
    await waitFor(() => {
      expect(screen.queryByText(b)).toBeNull();
      expect(screen.queryByText(bOnly)).toBeNull();
      expect(screen.queryByText(photoNotice)).toBeNull();
    });
    expectLinesInOrder([a, c, ...retainedNotes]);
    showNotes(retainedNotes);
    const after = await orderedRows(f);
    expect(after).toEqual([before[0], { ...before[2], position: 2 }]);
    const nodes = retainedNotes.map(line => screen.getByText(line));
    const unchanged = () => {
      retainedNotes.forEach((line, index) =>
        expect(screen.getByText(line)).toBe(nodes[index]),
      );
      expect(screen.queryByText(bOnly)).toBeNull();
      expect(screen.queryByText(photoNotice)).toBeNull();
    };
    expect(lifecycle.app.size + lifecycle.native.size).toBeGreaterThan(0);
    for (const phase of ['inactive', 'background', 'active'] as const) {
      await act(async () => {
        AppState.currentState = phase;
        for (const notify of [...lifecycle.app]) notify(phase);
        for (const notify of [...lifecycle.native])
          notify({ kind: phase === 'active' ? 'foreground' : 'phase' });
      });
      unchanged();
    }
    for (const available of [false, true]) {
      lifecycle.setAuthorized(available);
      await act(async () => {
        for (const notify of [...lifecycle.native])
          notify({ kind: 'protectedData', available });
      });
      unchanged();
    }
    expect(await orderedRows(f)).toEqual(after);
    expect(prepare).not.toHaveBeenCalled();
  });
});
