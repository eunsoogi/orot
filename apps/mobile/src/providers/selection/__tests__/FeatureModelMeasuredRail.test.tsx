import { render, screen } from '@testing-library/react-native';
import { NavigationPrimaryActionContext } from '../../../navigation/useNavigationPrimaryAction';
import { pageActionRailLayout } from '../../../navigation/navigationPageActionLayout';
import { ProviderSelectionViewport } from '../ProviderSelectionViewport';
import { ProviderSelectionFooter } from '../ProviderSelectionFooter';
import { createAppleSelectionOption } from '../options';

test('feature Settings retains its checkmark with a measured roomy route host', async () => {
  const geometry = pageActionRailLayout({
    height: 900,
    top: 20,
    bottom: 20,
    rootTabs: true,
    navigationCount: 5,
    actionCount: 2,
    hasContextualBack: true,
  });
  expect(geometry.fits).toBe(true);
  expect(geometry.capacity).toBeGreaterThanOrEqual(2);
  const register = jest.fn(() => () => {});
  const host = {
    routeKey: 'synthetic-settings',
    register,
    registerBackAction: () => () => {},
  };
  const option = createAppleSelectionOption('available', 4096);
  const view = (featureSections: boolean) => (
    <NavigationPrimaryActionContext.Provider value={host}>
      <ProviderSelectionViewport
        presentation="settings-provider"
        featureSections={featureSections}
        navigationRouteKey="synthetic-settings"
        onBack={async () => {}}
        overlay={null}
      >
        <ProviderSelectionFooter
          option={option}
          resolution={{ ok: true, provider: option.provider }}
          saving={false}
          message=""
          saveError={false}
          remoteAvailable={false}
          onConfirm={() => {}}
          onCancel={() => {}}
          featureLayout
        />
      </ProviderSelectionViewport>
    </NavigationPrimaryActionContext.Provider>
  );
  const control = await render(view(false));
  expect(register).toHaveBeenCalledWith(
    expect.objectContaining({
      actions: expect.arrayContaining([
        expect.objectContaining({
          systemImageName: 'checkmark',
          testID: 'provider-selection-confirm',
        }),
      ]),
    }),
  );
  await control.unmount();
  register.mockClear();
  await render(view(true));
  expect(register).toHaveBeenCalledWith(
    expect.objectContaining({
      actions: expect.arrayContaining([
        expect.objectContaining({
          id: 'confirm-provider',
          systemImageName: 'checkmark',
          directCommit: { kind: 'save', reason: null },
        }),
      ]),
    }),
  );
  expect(screen.queryByTestId('feature-model-commit')).toBeNull();
});
