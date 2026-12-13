import { act, render, waitFor } from '@testing-library/react-native';
import { Alert, AppState } from 'react-native';
import { OverviewRemovalRoute } from '../OverviewReportRemoval';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../../storage/secureDatabase';
import type { SqlDatabase } from '@orot/storage';
import { bindLocalProtectedDataGeneration } from '../../../encounterReview/localEncounterProtection';
import {
  createGeneratedReportReader,
  openGeneratedReportReader,
} from '../../../generatedReports/readers';
import { generatedReportCopy } from '../../../generatedReports/text';
import {
  NavigationPrimaryActionContext,
  type NavigationRouteAction,
  type NavigationPrimaryActionHost,
} from '../../../navigation/useNavigationPrimaryAction';
export function detail(database: SqlDatabase) {
  AppState.currentState = 'active';
  const back = jest.fn();
  const confirm = jest.fn(async () => true);
  jest.mocked(bindLocalProtectedDataGeneration).mockReturnValue(confirm);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(db => db === database);
  jest
    .mocked(openGeneratedReportReader)
    .mockResolvedValue(
      createGeneratedReportReader(database, undefined, db => db === database),
    );
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  let focused = true;
  const listeners = new Set<() => void>();
  const ownership = {
    isCurrent: () => focused,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
  let action: NavigationRouteAction | undefined;
  const host: NavigationPrimaryActionHost = {
    routeKey: 'analysis',
    register: ({ actions }) => {
      action = actions.find(
        item => item.testID === 'generated-material-detail-delete',
      );
      return () => {
        action = undefined;
      };
    },
    registerBackAction: () => () => {},
  };
  return {
    action: () => action,
    refocus() {
      for (const next of [false, true]) {
        focused = next;
        listeners.forEach(listener => listener());
      }
    },
    alert,
    back,
    confirm,
    show: (content: React.ReactElement) =>
      render(
        <NavigationPrimaryActionContext.Provider value={host}>
          <OverviewRemovalRoute value={{ ownership, back }}>
            {content}
          </OverviewRemovalRoute>
        </NavigationPrimaryActionContext.Provider>,
      ),
    async prompt(index = 0) {
      await waitFor(() =>
        expect(action).toMatchObject({
          accessibilityLabel: generatedReportCopy.catalogRemove,
          destructive: true,
          disabled: false,
        }),
      );
      await act(async () => {
        action!.onPress();
      });
      await waitFor(() => expect(alert).toHaveBeenCalledTimes(index + 1));
      const buttons = alert.mock.calls[index]![2]!;
      expect(buttons[1]?.style).toBe('destructive');
      return buttons;
    },
  };
}
