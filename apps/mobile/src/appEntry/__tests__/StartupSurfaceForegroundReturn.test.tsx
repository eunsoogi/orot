import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { useContext } from 'react';
import { AppState, Text, type AppStateStatus } from 'react-native';
import { t } from '../../i18n';
import { AssistantAppearanceProvider } from '../../assistantAppearance/AssistantAppearanceProvider';
import { appearanceStore } from '../../assistantAppearance/appearanceStore';
import {
  StartupInitialEntry,
  StartupOverviewCanonicalEntry,
} from '../StartupOverviewCanonicalEntry';
import {
  useStartupOverviewGroupReceipt,
  useStartupOverviewSelectionReceipt,
} from '../StartupOverviewViewReceipts';
import type { StartupOverviewReportOwner } from '../../routes/overview/StartupOverviewReportPreparation';

// The app switcher shows the real screen, so nothing may cover it while the
// app resigns active or enters the background. These cases pin the React side
// of those lifecycle orders: no startup surface, failure notice or blank root
// may appear or stick because the app resigned active, went to the background,
// or came back; the same mounted screen stays; a failed database open stays
// recoverable.

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

type Phase = Extract<AppStateStatus, 'active' | 'inactive' | 'background'>;
const orders: Record<string, readonly Phase[]> = {
  'background round trip': ['inactive', 'background', 'active'],
  'switcher opened and closed': ['inactive', 'active'],
  'quick return': ['background', 'active'],
  'repeated switcher visits': [
    'inactive',
    'active',
    'inactive',
    'background',
    'inactive',
    'active',
  ],
};

let listeners: ((phase: AppStateStatus) => void)[] = [];
const previousPhase = AppState.currentState;

beforeEach(() => {
  listeners = [];
  AppState.currentState = 'active';
  jest.mocked(AppState.addEventListener).mockImplementation((_, listener) => {
    listeners.push(listener);
    return {
      remove: () => {
        listeners = listeners.filter(entry => entry !== listener);
      },
    };
  });
});

afterAll(() => {
  AppState.currentState = previousPhase;
});

async function move(phases: readonly Phase[]) {
  for (const phase of phases)
    await act(async () => {
      AppState.currentState = phase;
      listeners.forEach(listener => listener(phase));
    });
}

const splash = () => screen.queryByTestId('startup-surface');
const recovery = () => screen.queryByText(t('assistantAppearance.loadError'));

let entry: NonNullable<React.ContextType<typeof StartupInitialEntry>>;
function SettledOverview() {
  const actor = useContext(StartupInitialEntry);
  if (actor) entry = actor;
  useStartupOverviewSelectionReceipt({ state: 'resolved', expects: new Set() });
  useStartupOverviewGroupReceipt('nextVisit', 'verified-empty');
  useStartupOverviewGroupReceipt('savedVisitQuestions', 'verified-empty');
  useStartupOverviewGroupReceipt('dailySummary', 'verified-empty');
  useStartupOverviewGroupReceipt('ordinary', 'ready');
  return <Text>retained overview</Text>;
}

test.each(Object.entries(orders))(
  'a settled first Overview stays shown without the splash after a %s',
  async (_, phases) => {
    await render(
      <StartupOverviewCanonicalEntry
        reportOwner={{} as StartupOverviewReportOwner}
      >
        <SettledOverview />
      </StartupOverviewCanonicalEntry>,
    );
    await act(() => {
      entry.classify('url', 'settled');
      entry.classify('reply', 'settled');
      entry.classify('reminders', 'settled');
    });
    const shown = screen.getByText('retained overview');
    expect(splash()).toBeNull();
    await move(phases);
    expect(splash()).toBeNull();
    expect(recovery()).toBeNull();
    // The same mounted element: nothing remounted or blanked the scene.
    expect(screen.getByText('retained overview')).toBe(shown);
    expect(shown).toBeVisible();
  },
);

test.each(Object.entries(orders))(
  'a failed database open stays a visible retry notice across a %s and recovers',
  async (_, phases) => {
    const load = jest.mocked(appearanceStore.load);
    load.mockClear();
    load.mockRejectedValueOnce(new Error('synthetic open failure'));
    await render(
      <AssistantAppearanceProvider>
        <Text>configured content</Text>
      </AssistantAppearanceProvider>,
    );
    expect(
      await screen.findByText(t('assistantAppearance.loadError')),
    ).toBeVisible();
    await move(phases);
    // Neither a black root nor the startup surface replaces the notice.
    expect(recovery()).toBeVisible();
    expect(splash()).toBeNull();
    load.mockResolvedValueOnce({ avatar: 'neutral', name: null });
    await fireEvent.press(screen.getByText(t('assistantAppearance.retry')));
    expect(await screen.findByText('configured content')).toBeVisible();
    expect(recovery()).toBeNull();
    expect(load).toHaveBeenCalledTimes(2);
  },
);

test.each(Object.entries(orders))(
  'configured content stays mounted with no appearance reload after a %s',
  async (_, phases) => {
    const load = jest.mocked(appearanceStore.load);
    load.mockClear();
    load.mockResolvedValue({ avatar: 'neutral', name: null });
    await render(
      <AssistantAppearanceProvider>
        <Text>configured content</Text>
      </AssistantAppearanceProvider>,
    );
    const shown = await screen.findByText('configured content');
    await move(phases);
    expect(screen.getByText('configured content')).toBe(shown);
    expect(shown).toBeVisible();
    expect(splash()).toBeNull();
    // An ordinary return reads nothing again.
    expect(load).toHaveBeenCalledTimes(1);
  },
);
