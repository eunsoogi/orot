// Synthetic data only: the stored caveats, notices and undated-document mark
// of a saved list, read by the real loader in Records and in Overview.
import '../../../test-support/mocks/conversationExecution';
import '../../generatedReports/testSupport/mockReportReader';
import { act, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  everyNote,
  everyNoteLine,
  expectLinesInOrder,
  notedQuestionText,
  putNotedVisitQuestion,
} from '../../agent/visitQuestions/testSupport/notedVisitQuestionFixture';

import { savedVisitNotesReaderFixture } from './testSupport/savedVisitNotesReaderFixture';

describe.each(['Records', 'Overview'] as const)('%s', place => {
  const fixture = savedVisitNotesReaderFixture(place);

  const open = async (generation: typeof everyNote) => {
    const { f } = fixture;
    await putNotedVisitQuestion(f.records, generation);
    const stored = await f.records.list('visit_question');
    await fixture.open();
    await screen.findByText(notedQuestionText);
    return stored;
  };

  test('shows every stored line below the questions and changes nothing stored', async () => {
    const stored = await open(everyNote);
    expectLinesInOrder([notedQuestionText, ...everyNoteLine]);
    expect(
      screen.queryByTestId('next-visit-caveat-truncated_results'),
    ).toBeNull();
    expect(await fixture.f.records.list('visit_question')).toEqual(stored);
    expect(fixture.prepare).not.toHaveBeenCalled();
  });

  test('keeps the same lines through app switch, background and lock', async () => {
    await open(everyNote);
    const { lifecycle } = fixture;
    const nodes = everyNoteLine.map(line => screen.getByText(line));
    const unchanged = () =>
      everyNoteLine.forEach((line, index) =>
        expect(screen.getByText(line)).toBe(nodes[index]),
      );
    const move = async (phase: 'inactive' | 'background' | 'active') => {
      await act(async () => {
        AppState.currentState = phase;
        for (const notify of [...lifecycle.app]) notify(phase);
        for (const notify of [...lifecycle.native])
          notify({ kind: phase === 'active' ? 'foreground' : 'phase' });
      });
      unchanged();
    };
    const lock = async (available: boolean) => {
      lifecycle.setAuthorized(available);
      await act(async () => {
        for (const notify of [...lifecycle.native])
          notify({ kind: 'protectedData', available });
      });
      unchanged();
    };
    expect(lifecycle.app.size + lifecycle.native.size).toBeGreaterThan(0);
    await move('inactive');
    await move('active');
    await move('background');
    await lock(false);
    await lock(true);
    await move('active');
  });

  test('draws no box when only a kind without a text is stored', async () => {
    await open({ version: 1, caveats: ['truncated_results'], sources: [] });
    expect(screen.queryByTestId('next-visit-caveats')).toBeNull();
    for (const line of everyNoteLine)
      expect(screen.queryByText(line)).toBeNull();
  });
});
