import { scrollEdgePage } from '../testSupport/scrollEdgePage';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { HealthKitImportScreen } from '../../healthkit/unifiedImport/HealthKitImportScreen';
import { unifiedHealthImportCopy } from '../../healthkit/unifiedImport/copy';

const { bottom, page } = scrollEdgePage();

function expectRailScroll(id: string) {
  const scroll = screen.getByTestId(id);
  expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBe(-84);
  expect(StyleSheet.flatten(scroll.props.contentContainerStyle)).toMatchObject({
    paddingRight: 108,
    paddingBottom: 56,
  });
  expect(scroll.props.scrollIndicatorInsets).toMatchObject({
    right: 0,
    bottom: 40,
  });
}

test('whole import route extends only its own edge while source selection and Back survive reflow', async () => {
  const onBack = jest.fn();
  const start = jest.fn();
  const screenContent = (
    <HealthKitImportScreen
      copy={unifiedHealthImportCopy}
      coordinator={{ start }}
      onBack={onBack}
    />
  );
  const rendered = await render(page(screenContent));
  const scroll = screen.getByTestId('unified-import-scroll');
  expectRailScroll('unified-import-scroll');
  await fireEvent.press(screen.getByTestId('unified-import-toggle-heartRate'));
  await rendered.rerender(page(screenContent, bottom));
  expect(screen.getByTestId('unified-import-scroll')).toBe(scroll);
  expect(StyleSheet.flatten(scroll.props.style)?.marginRight).toBeUndefined();
  expect(
    screen.getByTestId('unified-import-toggle-heartRate').props
      .accessibilityState.checked,
  ).toBe(true);
  await fireEvent.press(screen.getByTestId('healthkit-unified-import-back'));
  expect(onBack).toHaveBeenCalledTimes(1);
  expect(start).not.toHaveBeenCalled();
});
