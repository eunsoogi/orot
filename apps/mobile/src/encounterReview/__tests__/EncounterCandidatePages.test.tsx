import { fireEvent, render, screen } from '@testing-library/react-native';
import type { EncounterPending } from '@orot/agent-runtime';
import { EncounterCandidatePages } from '../EncounterCandidatePages';
import { EncounterReviewController } from '../controller';

test('pages the complete local review without silently selecting off-screen rows', async () => {
  const candidates = Array.from({ length: 33 }, (_, i) => ({
    id: 'candidate-' + i,
    kind: 'plan' as const,
    speaker: 'unknown' as const,
    text: 'Synthetic plan ' + i,
    evidence: [],
  }));
  const pending: EncounterPending = {
    sourceId: 'synthetic',
    threadId: 'synthetic-review',
    segments: [],
    candidates,
    conflicts: [],
  };
  const controller = new EncounterReviewController(
    pending.sourceId,
    {
      restore: async () => ({ status: 'pending', pending }),
      start: async () => ({ status: 'idle' }),
      decide: async () => ({ status: 'unavailable' }),
    },
    jest.fn(),
  );
  const renderPage = () => (
    <EncounterCandidatePages
      pending={controller.state.pending!}
      state={controller.state}
      controller={controller}
      disabled={false}
    />
  );
  await controller.restore();
  const view = await render(renderPage());
  const next = () =>
    fireEvent.press(screen.getByTestId('encounter-candidates-next'));
  // Replace the snapshot before React delivers the previous button's callback.
  await controller.restore();
  await next();
  expect(screen.getByTestId('encounter-candidate-0')).toBeTruthy();
  expect(screen.queryByTestId('encounter-candidate-12')).toBeNull();
  await view.rerender(renderPage());
  await next();
  expect(screen.queryByTestId('encounter-candidate-0')).toBeNull();
  expect(screen.getByTestId('encounter-candidate-12')).toBeTruthy();
  await fireEvent.press(screen.getByTestId('encounter-candidates-next'));
  expect(screen.getByTestId('encounter-candidate-32')).toBeTruthy();
  expect(screen.queryByTestId('encounter-candidates-next')).toBeNull();
  await fireEvent.press(screen.getByTestId('encounter-select-candidate-32'));
  expect(controller.state.selected).toEqual(['candidate-32']);
  await view.rerender(renderPage());
  expect(screen.getByTestId('encounter-select-candidate-32')).toHaveProp(
    'accessibilityState',
    expect.objectContaining({ selected: true }),
  );
  controller.dispose();
});

test('multiline edits through one native field per candidate preserve selection and field bounds', async () => {
  const pending: EncounterPending = {
    sourceId: 'synthetic-encounter',
    threadId: 'synthetic-encounter-review',
    segments: [],
    conflicts: [],
    candidates: [
      {
        id: 'candidate-0',
        kind: 'medication',
        speaker: 'unknown',
        text: 'Synthetic candidate',
        dosageInstruction: 'Synthetic instruction',
        evidence: [],
      },
      {
        id: 'candidate-1',
        kind: 'plan',
        speaker: 'unknown',
        text: 'Synthetic plan',
        evidence: [],
      },
    ],
  };
  const decide = jest.fn(async () => ({ status: 'unavailable' as const }));
  const controller = new EncounterReviewController(
    pending.sourceId,
    {
      restore: async () => ({ status: 'pending', pending }),
      start: async () => ({ status: 'idle' }),
      decide,
    },
    jest.fn(),
  );
  const page = () => (
    <EncounterCandidatePages
      pending={controller.state.pending!}
      state={controller.state}
      controller={controller}
      disabled={false}
    />
  );
  await controller.restore();
  const view = await render(page());
  const text = screen.getByTestId('encounter-text-candidate-0');
  const dose = screen.getByTestId('encounter-dosage-candidate-0');
  expect(screen.queryByTestId('encounter-dosage-candidate-1')).toBeNull();
  for (const input of [text, dose]) {
    expect(input).toHaveProp('multiline', true);
    expect(input).toHaveStyle({ minHeight: 72, textAlignVertical: 'top' });
  }
  expect(text).toHaveProp('maxLength', 2000);
  expect(dose).toHaveProp('maxLength', 1000);
  await fireEvent.changeText(text, 'Edited statement\nSynthetic line two');
  await view.rerender(page());
  await fireEvent.changeText(dose, 'Edited instruction\nSynthetic line two');
  await view.rerender(page());
  expect(screen.getByTestId('encounter-text-candidate-0')).toBe(text);
  expect(screen.getByTestId('encounter-dosage-candidate-0')).toBe(dose);
  expect(text).toHaveDisplayValue('Edited statement\nSynthetic line two');
  expect(dose).toHaveDisplayValue('Edited instruction\nSynthetic line two');
  expect(controller.state.selected).toEqual(['candidate-0', 'candidate-1']);
  await fireEvent.press(screen.getByTestId('encounter-select-candidate-0'));
  expect(controller.state.selected).toEqual(['candidate-1']);
  expect(decide).not.toHaveBeenCalled();
  controller.dispose();
});
