import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import {
  captureDisplayTransitions,
  exerciseDisplayTransitions,
} from '../../../test-support/displayTransitions';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { GeneratedReportBrowser } from '../GeneratedReportBrowser';
import { GeneratedReportDetailDestination } from '../GeneratedReportDetailDestination';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import type { GeneratedReportRow } from '../types';
jest.mock('../readers', () => ({ openGeneratedReportReader: jest.fn() }));
const row: GeneratedReportRow = {
  key: 'conversation:pending',
  id: 'pending',
  kind: 'daily_report',
  origin: 'conversation',
  createdAt: '2035-01-02T14:00:00.000Z',
  unavailable: false,
};
const article = 'A saved synthetic result';
const item = 'generated-report-' + row.key;
test.each(['list', 'embedded', 'detail'] as const)(
  'resume only an interrupted material %s read without publishing its stale error',
  async part => {
    const app = captureDisplayTransitions();
    const native = installOverviewNativeSceneFixture();
    const wait = Promise.withResolvers<never>();
    const list = jest.fn().mockResolvedValue([row]);
    const read = jest.fn().mockResolvedValue({ paragraphs: [article] });
    const pending = part === 'list' ? list : read;
    pending.mockReturnValueOnce(wait.promise);
    const open = jest
      .mocked(openGeneratedReportReader)
      .mockClear()
      .mockResolvedValue({
        list,
        read,
        readBookmarkedDiseasePossibilities: jest.fn(),
      });
    const view = await render(
      <NavigationMotionContext.Provider value={true}>
        {part === 'detail' ? (
          <GeneratedReportDetailDestination active row={row} />
        ) : (
          <GeneratedReportBrowser destination open={open} />
        )}
      </NavigationMotionContext.Provider>,
    );
    try {
      if (part === 'embedded')
        await fireEvent.press(await screen.findByTestId(item));
      await waitFor(() => expect(pending).toHaveBeenCalledTimes(1));
      await act(async () => app.move('inactive'));
      await act(async () => app.move('background'));
      await act(async () => app.lock());
      await act(async () => wait.reject(new Error('interrupted storage')));
      expect(screen.queryByText(copy.failed)).toBeNull();
      expect(screen.queryByTestId('generated-report-detail-retry')).toBeNull();
      expect(screen.queryByText(copy.unavailable)).toBeNull();
      await act(async () => app.move('active'));
      expect(pending).toHaveBeenCalledTimes(1);
      await act(async () => app.unlock());
      const stable =
        part === 'list'
          ? await screen.findByTestId(item)
          : await screen.findByText(article);
      const calls = open.mock.calls.length;
      await exerciseDisplayTransitions(app, () => {
        expect(
          part === 'list'
            ? screen.getByTestId(item)
            : screen.getByText(article),
        ).toBe(stable);
        expect(open).toHaveBeenCalledTimes(calls);
        expect(pending).toHaveBeenCalledTimes(2);
      });
      await act(async () => app.move('background'));
      await act(async () => notifyLocalDataCleared());
      expect(screen.queryByText(article)).toBeNull();
      expect(screen.queryByTestId(item)).toBeNull();
    } finally {
      await view.unmount();
      native.restore();
      app.restore();
    }
  },
);

test.each(['visit', 'conversation'] as const)(
  'a committed %s withdrawal retires only the exact displayed body even under lock',
  async origin => {
    const app = captureDisplayTransitions();
    const native = installOverviewNativeSceneFixture();
    const visit = origin === 'visit';
    const selection: GeneratedReportRow = visit
      ? {
          ...row,
          origin,
          id: 'appointment',
          key: 'visit:appointment',
          kind: 'visit_questions',
        }
      : row;
    const question = {
      id: 'question-2',
      questionText: article,
      rationale: 'Synthetic reason',
      priority: 'routine',
    };
    const read = jest
      .fn()
      .mockResolvedValue(
        visit
          ? {
              paragraphs: [],
              visitQuestions: [
                { ...question, id: 'question-1', questionText: 'Other text' },
                question,
              ],
            }
          : { paragraphs: [article] },
      );
    const open = jest
      .mocked(openGeneratedReportReader)
      .mockClear()
      .mockResolvedValue({
        list: jest.fn(),
        read,
        readBookmarkedDiseasePossibilities: jest.fn(),
      });
    const view = await render(
      <NavigationMotionContext.Provider value>
        <GeneratedReportDetailDestination active row={selection} />
      </NavigationMotionContext.Provider>,
    );
    const deleted = (id: string) =>
      notifyLocalSourceDeleted('local', undefined, {
        catalogRemoval: true,
        artifactIds: new Set(),
        summaryIds: new Set(),
        scopedDerivedDeletion: visit
          ? { visitQuestionIds: new Set([id]) }
          : { invalidatedArtifactIds: new Set([id]) },
      });
    try {
      const shown = await screen.findByText(article);
      await act(async () => app.move('background'));
      await act(async () => app.lock());
      await act(async () => deleted(visit ? selection.id : 'another'));
      expect(screen.getByText(article)).toBe(shown);
      await act(async () => deleted(visit ? question.id : selection.id));
      expect(screen.queryByText(article)).toBeNull();
      expect(screen.getByText(copy.unavailable)).toBeVisible();
      await act(async () => app.move('active'));
      await act(async () => app.unlock());
      expect(screen.queryByText(article)).toBeNull();
      expect(open).toHaveBeenCalledTimes(1);
      expect(read).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
      native.restore();
      app.restore();
    }
  },
);
