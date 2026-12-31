import '../../../test-support/mocks/safeArea';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createGeneratedReportReader } from '../../generatedReports/readers';
import {
  observePatternSourceSheet,
  patternSourceSheetId as sheetId,
} from './testSupport/healthPatternSourceSheetFixture';
import { presentSavedHealthPattern } from './healthPatternResultPresentation';
import {
  ownedPatternScreenFixture,
  other,
  rows,
} from './testSupport/ownedPatternScreenFixture';

jest.mock('../../assistantAppearance/AssistantAppearanceProvider', () => ({
  useAssistantAppearance: () => ({
    ready: true,
    value: { name: '합성 비서', avatar: 'neutral' },
    edit: jest.fn(),
  }),
}));

test.each(['daily', 'weekdays', 'dense'] as const)(
  'every %s result opens its records in the pushed source sheet and reopens from the saved list',
  async records => {
    const f = ownedPatternScreenFixture();
    const sourceSheet = observePatternSourceSheet();
    try {
      await f.mount(records, 2, 'pushed-route');
      const count = rows().length;
      expect(count).toBeGreaterThanOrEqual(3);
      for (let index = 0; index < count; index++) {
        await other();
        await fireEvent.press(rows()[index]!);
        await waitFor(() => expect(f.launch).toHaveBeenCalledTimes(index + 1));
        const result = await act(
          async () => f.launch.mock.results[index]!.value,
        );
        if (
          result.status !== 'ready' &&
          result.status !== 'no-meaningful-difference'
        )
          throw Error('Pattern comparison did not settle');
        expect(await screen.findByText(result.statement)).toBeVisible();
        const calls = f.generate.mock.calls.length;
        // A second visit is a new gesture with its own proof.
        for (let visit = 0; visit < 2; visit++) {
          await sourceSheet.open(0);
          await waitFor(() =>
            expect(
              screen.queryByTestId('ai-feature-source-loading'),
            ).toBeNull(),
          );
          expect(screen.getByTestId('ai-feature-source-content')).toBeVisible();
          expect(screen.queryByTestId('ai-feature-source-changed')).toBeNull();
          expect(
            screen.queryByTestId('ai-feature-source-unavailable'),
          ).toBeNull();
          await fireEvent.press(
            screen.getByTestId('conversation-personal-source-close'),
          );
          expect(screen.queryByTestId(sheetId)).toBeNull();
          expect(screen.getByText(result.statement)).toBeVisible();
        }
        expect(f.generate).toHaveBeenCalledTimes(calls);

        const unexpected = jest.fn(async () => {
          throw Error('A saved result must not read or compute again');
        });
        const reader = createGeneratedReportReader(
          f.db.database,
          { data: unexpected, records: unexpected },
          db => db === f.db.database,
        );
        const list = await reader.list();
        expect(list).toHaveLength(index + 1);
        const reopened = await Promise.all(
          list.map(row => reader.read(row, new AbortController().signal)),
        );
        const statements = reopened.map(
          detail =>
            detail?.healthPattern &&
            presentSavedHealthPattern(detail.healthPattern)?.statement,
        );
        expect(statements).toContain(result.statement);
        expect(
          reopened.every(
            detail => detail?.conversationSources?.citations.length,
          ),
        ).toBe(true);
        expect(unexpected).not.toHaveBeenCalled();
        expect(f.generate).toHaveBeenCalledTimes(calls);
      }
    } finally {
      sourceSheet.restore();
      await f.close();
    }
  },
);

test.each([
  ['lock', 'before the read'],
  ['background', 'before the read'],
  ['lock', 'during the read'],
  ['background', 'during the read'],
] as const)(
  'a source still loading at a %s %s finishes on return with the same records',
  async (edge, moment) => {
    const f = ownedPatternScreenFixture();
    try {
      await f.mount('daily', 2, 'pushed-route');
      await fireEvent.press(rows()[0]!);
      const card = await screen.findByTestId('health-pattern-result');
      const calls = f.generate.mock.calls.length;
      // iOS leaves the foreground before it announces the lock.
      const leave = () => {
        f.setPhase(edge === 'lock' ? 'inactive' : 'background');
        if (edge === 'lock') f.lock();
      };
      await fireEvent.press(screen.getByTestId('health-pattern-source-0'));
      await screen.findByTestId(sheetId);
      const layout = () =>
        fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
      const interrupted = jest.fn(leave);
      if (moment === 'before the read') {
        await act(async () => interrupted());
        await layout();
      } else {
        f.db.hooks.beforeStatement = () => {
          f.db.hooks.beforeStatement = undefined;
          interrupted();
        };
        await layout();
        await fireEvent(
          screen.getByTestId('ai-feature-source-content-start'),
          'layout',
        );
      }
      await waitFor(() => expect(interrupted).toHaveBeenCalledTimes(1));
      // Away from the app the sheet keeps waiting; it never claims a change.
      expect(screen.getByTestId('ai-feature-source-loading')).toBeVisible();
      await act(async () => {
        if (edge === 'lock') f.unlock();
        f.setPhase('active');
      });
      await waitFor(() =>
        expect(screen.queryByTestId('ai-feature-source-loading')).toBeNull(),
      );
      expect(screen.queryByTestId('ai-feature-source-changed')).toBeNull();
      expect(screen.getByTestId('ai-feature-source-content')).toBeVisible();
      await fireEvent.press(
        screen.getByTestId('conversation-personal-source-close'),
      );
      expect(screen.getByTestId('health-pattern-result')).toBe(card);
      expect(f.generate).toHaveBeenCalledTimes(calls);
      expect(f.launch).toHaveBeenCalledTimes(1);
    } finally {
      await f.close();
    }
  },
);

test('access lost before the first read offers a retry instead of claiming changed evidence', async () => {
  const f = ownedPatternScreenFixture();
  try {
    await f.mount('daily', 2, 'pushed-route');
    await fireEvent.press(rows()[0]!);
    await screen.findByTestId('health-pattern-result');
    await fireEvent.press(screen.getByTestId('health-pattern-source-0'));
    await screen.findByTestId(sheetId);
    f.setProtection(false);
    await fireEvent(screen.getByTestId('ai-feature-source-detail'), 'layout');
    expect(
      await screen.findByTestId('ai-feature-source-unavailable'),
    ).toBeVisible();
    expect(screen.queryByTestId('ai-feature-source-changed')).toBeNull();
    expect(screen.queryByTestId('ai-feature-source-content')).toBeNull();
    f.setProtection(true);
    await fireEvent.press(screen.getByTestId('ai-feature-source-retry'));
    expect(
      await screen.findByTestId('ai-feature-source-content'),
    ).toBeVisible();
  } finally {
    await f.close();
  }
});
