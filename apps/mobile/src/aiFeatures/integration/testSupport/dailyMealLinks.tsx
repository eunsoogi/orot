import type { EvidenceReference } from '@orot/agent-runtime';
import { emptyMealNutrients, type DailyReportIdentity } from '@orot/domain';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useState } from 'react';
import { food } from '../../../../../../packages/storage/__tests__/mealStorageSupport';
import { t } from '../../../i18n';
import { DailyReportSourceLinks } from '../DailyReportSourceLinks';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import { shownLines, shownSource } from './shownSource';
import type { editStoredMeal } from './visitMealChanges';
import type { withLockedDailyReport } from './withLockedDailyReport';

type Fixture = Parameters<Parameters<typeof withLockedDailyReport>[2]>[0];
type App = Awaited<ReturnType<Fixture['app']>>;
type Patch = Parameters<typeof editStoredMeal>[1];

const lunch = food({ name: 'Synthetic lunch' });
const lines = (
  { name = ['Synthetic lunch'], time = 'PM 12:00', slot = '점심' } = {},
  // The heading of the section comes first.
) => [
  '식단 기록',
  ...name,
  '식사 시간',
  `2035. 1. 1. (월) ${time}`,
  '끼니',
  slot,
];

/** What a press shows of the lunch that no one edited. */
export const uneditedLunch = lines();

/** Each edit of the lunch with every line that a press then shows. No line is a
 * nutrition number. The meal editor renews `updatedAt` with each of them. */
export const lunchEdits: Record<
  string,
  { readonly patch: Patch; readonly lines: readonly string[] }
> = {
  time: {
    patch: { occurredAt: '2035-01-01T05:00:00.000Z' },
    lines: lines({ time: 'PM 2:00' }),
  },
  'UTC offset': {
    patch: { utcOffsetMinutes: 480 },
    lines: lines({ time: 'AM 11:00' }),
  },
  slot: { patch: { slot: 'snack' }, lines: lines({ slot: '간식' }) },
  'menu name': {
    patch: { menuItems: [{ ...lunch, name: 'Edited lunch' }] },
    lines: lines({ name: ['Edited lunch'] }),
  },
  // No line and no empty row stands in for the names.
  'last menu name removed': {
    patch: { menuItems: [] },
    lines: lines({ name: [] }),
  },
  nutrition: {
    patch: {
      menuItems: [
        {
          ...lunch,
          nutrientsPerServing: {
            ...lunch.nutrientsPerServing,
            energyKcal: 900,
          },
        },
      ],
    },
    lines: uneditedLunch,
  },
  portion: {
    patch: { menuItems: [{ ...lunch, portion: 2 }] },
    lines: uneditedLunch,
  },
  'party size': { patch: { partySize: 3 }, lines: uneditedLunch },
  'nothing but updatedAt': { patch: {}, lines: uneditedLunch },
  'all nutrition removed': {
    patch: {
      menuItems: [
        {
          ...lunch,
          nutritionSource: null,
          nutrientsPerServing: emptyMealNutrients(),
        },
      ],
    },
    lines: uneditedLunch,
  },
};

const linkLabel = (label: string) =>
  t('dailyReport.documentSourceOpen', { label });

/** The links of the saved report, with the real source screen for a press. */
export function dailyMealLinks(
  { dailyReportSources, readSource, report }: App,
  identity: DailyReportIdentity,
) {
  function Links() {
    const [reference, setReference] = useState<EvidenceReference>();
    return (
      <>
        <DailyReportSourceLinks
          identity={identity}
          runId={report.runId}
          revision={report.revision}
          resolve={dailyReportSources}
          onOpen={setReference}
          onStale={() => {
            throw new Error('The report did not change.');
          }}
          testIDPrefix="daily"
        />
        {reference ? (
          <EvidenceSourceDetailScreen
            sheet
            reference={reference}
            readSource={readSource}
            onBack={jest.fn()}
          />
        ) : null}
      </>
    );
  }
  const ask = () => fireEvent.press(screen.getByTestId('daily-sources'));
  const failed = () => screen.queryByText(t('aiFeatures.source.unavailable'));
  return {
    render: () => render(<Links />),
    /** Asks for the links and waits until they, or the failure, are shown. */
    async list() {
      await ask();
      await waitFor(() =>
        expect(failed() ?? !screen.queryByTestId('daily-sources')).toBeTruthy(),
      );
      if (failed()) return 'unavailable';
      const [more] = screen.queryAllByLabelText(/^근거 \d+개 더 보기$/u);
      if (more) await fireEvent.press(more);
      return screen
        .getAllByRole('button')
        .map(button => String(button.props.accessibilityLabel))
        .filter(label => label.startsWith(linkLabel('')));
    },
    /** Presses a listed link and returns what the source screen shows. */
    async press(name: string) {
      await fireEvent.press(screen.getByLabelText(linkLabel(name)));
      await waitFor(() => expect(shownSource()).not.toBe('reading'));
      const status = shownSource();
      if (status === 'missing')
        expect(screen.getByText(t('aiFeatures.source.missing'))).toBeTruthy();
      return status === 'content' ? shownLines() : status;
    },
    names: (...names: readonly string[]) => names.map(linkLabel),
  };
}
