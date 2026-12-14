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
