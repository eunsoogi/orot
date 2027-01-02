import { act, render, screen, waitFor } from '@testing-library/react-native';
import { ColdOverviewMountMarker } from '../ColdOverviewMountMarker';
import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';

jest.mock('../../providers/diagnostics', () => ({
  readProviderDiagnosticsBridge: jest.fn(),
}));

jest.mock('../OrotColdOverviewMountNativeComponent', () => {
  const { createElement } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  return (props: object) =>
    createElement(View, { ...props, testID: 'synthetic-mount-marker' });
});

test('only a supported native observation mounts the inert marker and native end removes it permanently', async () => {
  const global = globalThis as { nativeFabricUIManager?: unknown };
  const original = global.nativeFabricUIManager;
  const marker = () =>
    screen.queryByTestId('synthetic-mount-marker', {
      includeHiddenElements: true,
    });
  try {
    global.nativeFabricUIManager = undefined;
    const unsupported = await render(<ColdOverviewMountMarker />);
    expect(marker()).toBeNull();
    await unsupported.unmount();

    global.nativeFabricUIManager = {};
    jest.mocked(readProviderDiagnosticsBridge).mockReturnValue(undefined);
    const noRecorder = await render(<ColdOverviewMountMarker />);
    expect(marker()).toBeNull();
    await noRecorder.unmount();

    let ended!: () => void;
    const awaitColdOverviewEnd = jest.fn(
      () => new Promise<void>(resolve => (ended = resolve)),
    );
    jest.mocked(readProviderDiagnosticsBridge).mockReturnValue({
      report: jest.fn(),
      awaitFirstDisplay: jest.fn(async () => undefined),
      awaitColdOverviewEnd,
    });
    const active = await render(<ColdOverviewMountMarker />);
    expect(marker()).toHaveStyle({ position: 'absolute', width: 0, height: 0 });
    expect(marker()).toHaveProp('pointerEvents', 'none');
    expect(marker()).toHaveProp('accessible', false);
    expect(marker()).toHaveProp('accessibilityElementsHidden', true);
    expect(marker()).toHaveProp(
      'importantForAccessibility',
      'no-hide-descendants',
    );
    expect(marker()).toHaveProp('collapsable', false);
    await waitFor(() => expect(awaitColdOverviewEnd).toHaveBeenCalledTimes(1));
    await active.unmount();
    const replacement = await render(<ColdOverviewMountMarker />);
    expect(marker()).not.toBeNull();
    expect(awaitColdOverviewEnd).toHaveBeenCalledTimes(1);
    await act(() => ended());
    expect(marker()).toBeNull();
    await replacement.unmount();

    const returned = await render(<ColdOverviewMountMarker />);
    expect(marker()).toBeNull();
    expect(awaitColdOverviewEnd).toHaveBeenCalledTimes(1);
    await returned.unmount();
  } finally {
    global.nativeFabricUIManager = original;
  }
});
