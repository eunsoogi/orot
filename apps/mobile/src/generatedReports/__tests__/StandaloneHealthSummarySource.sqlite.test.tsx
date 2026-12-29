import '../testSupport/mockReportReader';
import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { protectedData } from '../../../test-support/mocks/unlockedDevice';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { NavigationMotionContext } from '../../navigation/NavigationMotionContext';
import { installReportAppState } from '../../routes/testSupport/generatedReportPublicSourceFixture';
import { renderRecordsRouteTest } from '../../routes/testSupport/renderRecordsRouteTest';
import { GeneratedReportContent } from '../GeneratedReportContent';
import { openGeneratedReportReader } from '../readers';
import { generatedReportCopy as copy } from '../text';
import {
  historicalSummaryText as original,
  holdMockHealthSummaryProtection as nativeProtection,
  recentSummary as recent,
  standaloneHealthSummaryFixture as fixture,
} from '../testSupport/standaloneHealthSummaryFixture';

beforeEach(() => {
  nativeProtection();
});
test.each([83, 'beats/min'])(
  'same-record correction to %s keeps the exact body',
  async value => {
    const f = await fixture();
    try {
      // #3142: only a directly cited row's correction makes the body historical.
      await f.cite();
      const bytes = await f.body();
      await f.revise(value);
      expect(await f.body()).toBe(bytes);
      const { createdAt, id, key, kind, origin } = f.row;
      expect(await recent(f)).toStrictEqual({
        createdAt,
        id,
        key,
        kind,
        origin,
        unavailable: false,
      });
      const detail = await f.read();
      expect(detail?.paragraphs).toContain(original);
      expect(detail?.warning).not.toContain(copy.historicalHealthSummary);
      const sources = detail?.conversationSources;
      expect(sources?.citations).toHaveLength(1);
      if (!sources || !('standaloneSummaryRevision' in sources.target))
        throw new Error('Missing standalone source target.');
      const { target, citations } = sources;
      const openSource = () =>
        f.reader.standaloneSummarySources?.(
          target,
          citations[0]!.ordinal,
          new AbortController().signal,
        );
      // Each press asks the device whether the protected data can be read.
      protectedData.available = false;
      await expect(openSource()).resolves.toBeUndefined();
      protectedData.available = true;
      const selected = await openSource();
      expect(selected).toBeDefined();
      const source = await selected?.read(new AbortController().signal);
      expect(source).toMatchObject({
        status: 'available',
        document: {
          sourceKind: 'health_context_period',
          report: {
            quantities: [
              expect.objectContaining({
                unit: typeof value === 'string' ? value : 'count/min',
                days: [
                  expect.objectContaining({
                    latest: typeof value === 'number' ? value : 72,
                  }),
                ],
              }),
            ],
          },
        },
      });
      expect(f.unexpectedSourceRead).not.toHaveBeenCalled();
      const onOpenCitation = jest.fn();
      const ui = await render(
        <NavigationMotionContext.Provider value>
          <GeneratedReportContent
            detail={detail!}
            onOpenCitation={onOpenCitation}
          />
        </NavigationMotionContext.Provider>,
      );
      expect(ui.getByText(original)).toBeVisible();
      const sourceButton = ui.getByRole('button', { name: '건강 기록' });
      expect(sourceButton).toBeVisible();
      await fireEvent.press(sourceButton);
      expect(onOpenCitation).toHaveBeenCalledWith(
        { target: sources.target, ordinal: sources.citations[0]!.ordinal },
        sources.citations[0],
      );
      // A read while the device is locked ends, and the next one opens.
      protectedData.available = false;
      expect(await selected?.read(new AbortController().signal)).toEqual({
        status: 'unavailable',
      });
      protectedData.available = true;
      expect(await selected?.read(new AbortController().signal)).toMatchObject({
        status: 'available',
      });
      await ui.unmount();
      await f.quarantine();
      // An unverified period stops new use, not what is already saved.
      expect(await recent(f)).toBeDefined();
      expect((await f.read())?.paragraphs).toContain(original);
      expect(await selected?.read(new AbortController().signal)).toMatchObject({
        status: 'available',
      });
    } finally {
      f.close();
    }
  },
);

test.each(['Back', 'native lock', 'database replacement'] as const)(
  'the visible Records source handles %s after loading the edited period',
  async action => {
    AppState.currentState = 'active';
    const move = installReportAppState();
    const protection = nativeProtection();
    const f = await fixture();
    try {
      await f.revise(83);
      jest.mocked(openGeneratedReportReader).mockResolvedValue(f.reader);
      const navigation = await renderRecordsRouteTest();
      await fireEvent.press(
        screen.getByTestId('records-open-generated-reports'),
      );
      await fireEvent.press(
        await screen.findByTestId(`generated-report-${f.row.key}`),
      );
      await waitFor(() => expect(screen.getByText(original)).toBeVisible());
      await fireEvent.press(
        await screen.findByTestId('generated-report-source-citation-0'),
      );
      expect(navigation.getSnapshot().currentRoute.name).toBe(
        'generated-report-source',
      );
      const body = await screen.findByTestId('ai-feature-source-content');
      expect(body).toBeVisible();
      const proofCount = protection.verify.mock.calls.length;
      await move('background');
      await act(() => protection.phase());
      await move('active');
      expect(screen.getByTestId('ai-feature-source-content')).toBe(body);
      expect(protection.verify).toHaveBeenCalledTimes(proofCount);
      if (action !== 'Back') {
        if (action === 'native lock') {
          await act(async () => protection.lock());
          expect(screen.getByTestId('ai-feature-source-content')).toBe(body);
          expect(protection.verify).toHaveBeenCalledTimes(proofCount);
          return;
        } else {
          await move('background');
          await act(() => protection.phase());
          f.replaceOwner();
          await move('active');
        }
        expect(AppState.currentState).toBe('active');
        expect(
          screen.getByTestId('generated-report-source-unavailable'),
        ).toBeVisible();
        expect(screen.queryByTestId('ai-feature-source-content')).toBeNull();
      } else {
        await fireEvent.press(screen.getByTestId('navigation-back'));
        await waitFor(() => expect(screen.getByText(original)).toBeVisible());
      }
    } finally {
      jest.restoreAllMocks();
      f.close();
    }
  },
);

test('a cited source deleted after selection leaves the cited period open without it', async () => {
  const f = await fixture();
  try {
    await f.cite();
    await f.revise(83);
    const sources = (await f.read())?.conversationSources;
    if (!sources || !('standaloneSummaryRevision' in sources.target))
      throw new Error('Missing standalone source target.');
    const signal = new AbortController().signal;
    const selected = await f.reader.standaloneSummarySources?.(
      sources.target,
      sources.citations[0]!.ordinal,
      signal,
    );
    expect(selected).toBeDefined();
    await f.repository.delete('health_observation', f.inside.id);
    expect(JSON.stringify(await f.read())).toContain(original);
    const period = await selected?.read(signal);
    expect(period).toMatchObject({
      status: 'available',
      document: { sourceKind: 'health_context_period' },
    });
    expect(JSON.stringify(period)).not.toContain(f.inside.id);
  } finally {
    f.close();
  }
});
