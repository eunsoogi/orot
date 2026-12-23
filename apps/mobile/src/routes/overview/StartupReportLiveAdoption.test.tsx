import { render, screen } from '@testing-library/react-native';
import { Text } from 'react-native';
import { AppRuntimeActivation } from '../../appEntry/AppRuntimeActivation';
import { ConversationSessionsProvider } from '../../ragConversation/ConversationSessionsContext';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { StartupOverviewReportInputs } from './StartupOverviewReportViews';
import { useOverviewOwnedHealthWidgets } from './OverviewOwnedHealthWidgets';
import {
  OverviewOwnedArtifacts,
  useOverviewOwnedTemplates,
} from './OverviewOwnedArtifacts';

jest.mock('./OverviewOwnedHealthWidgets');
jest.mock('./useOverviewDailyReportArtifact', () => ({
  useOverviewDailyReportArtifact: () => undefined,
}));

const visual = 'Exact prepared synthetic body';
const services = {} as AiFeatureServices;
const ownership = { isCurrent: () => true } as NavigationRouteOwnership;
const current = () => true;
const open = jest.fn();
function Cards() {
  return useOverviewOwnedTemplates().possibility ?? null;
}

test.each([
  'canonical adopts',
  'protected rollover',
  'late model failure',
] as const)(
  'preserves the exact body only through its current startup report owner: %s',
  async mode => {
    let isCurrent = true;
    const reports = {
      possibility: {
        status: 'ready' as const,
        result: {
          paragraphs: [],
          conversationPossibility: {
            title: 'Structured synthetic report',
            sections: [{ title: 'Synthetic section', content: visual }],
          },
          possibilityOriginalCurrent: () => isCurrent,
        },
      },
      current: () => isCurrent,
      confirm: async () => isCurrent,
      retire: () => {},
    };
    const mock = jest.mocked(useOverviewOwnedHealthWidgets);
    const launcherMetadata = {
      possibilitySavedDate: undefined,
      possibilityReceipt: undefined,
      possibilitySettledWithoutArchiveLease: false,
    };
    mock.mockReturnValue({
      ...launcherMetadata,
      possibility: <Text>Live proof pending</Text>,
      possibilitySettled: false,
    });
    const draw = (active: boolean) => (
      <AppRuntimeActivation.Provider value={active}>
        <StartupOverviewReportInputs.Provider
          value={{ state: 'checked', reports }}
        >
          <ConversationSessionsProvider>
            <OverviewOwnedArtifacts
              ownership={ownership}
              isCurrent={current}
              services={services}
              onOpenSource={open}
              prepare={undefined}
            >
              <Cards />
            </OverviewOwnedArtifacts>
          </ConversationSessionsProvider>
        </StartupOverviewReportInputs.Provider>
      </AppRuntimeActivation.Provider>
    );
    const view = await render(draw(false));
    expect(screen.getByText(visual)).toBeVisible();
    await view.rerender(draw(true));
    expect(screen.getByText(visual)).toBeVisible();
    expect(screen.queryByText('Live proof pending')).toBeNull();
    if (mode === 'late model failure') {
      mock.mockReturnValue({
        ...launcherMetadata,
        possibility: <Text>Live model unavailable</Text>,
        possibilitySettled: true,
        possibilitySettledWithoutArchiveLease: true,
      });
      await view.rerender(draw(true));
      expect(screen.getByText(visual)).toBeVisible();
      expect(screen.queryByText('Live model unavailable')).toBeNull();
      isCurrent = false;
      await view.rerender(draw(true));
      expect(screen.queryByText(visual)).toBeNull();
      expect(screen.getByText('Live model unavailable')).toBeVisible();
      return;
    }
    if (mode === 'protected rollover') {
      isCurrent = false;
      await view.rerender(draw(true));
      expect(screen.queryByText(visual)).toBeNull();
      expect(screen.queryByTestId('overview-create-possibility')).toBeNull();
      return;
    }
    mock.mockReturnValue({
      ...launcherMetadata,
      possibility: (
        <>
          <Text>{visual}</Text>
          <Text>Canonical owner</Text>
        </>
      ),
      possibilitySettled: true,
    });
    await view.rerender(draw(true));
    expect(screen.getByText(visual)).toBeVisible();
    expect(screen.getByText('Canonical owner')).toBeVisible();
    mock.mockReturnValue({
      ...launcherMetadata,
      possibility: <Text>Live proof pending</Text>,
      possibilitySettled: false,
    });
    await view.rerender(draw(true));
    expect(screen.queryByText(visual)).toBeNull();
    expect(screen.getByText('Live proof pending')).toBeVisible();
  },
);
