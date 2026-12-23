import '../../../test-support/mocks/hiddenSymbols';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { Button, View } from 'react-native';
import { t } from '../../i18n';
import {
  NavigationPrimaryActionContext,
  useNavigationPrimaryActionHost,
  type NavigationRouteAction,
} from '../../navigation/useNavigationPrimaryAction';
import { MedicalDocumentImportAction } from '../MedicalDocumentImportAction';
import { MedicalDocumentReview } from '../MedicalDocumentReview';
import { NavigationRootLayoutContext } from '../../navigation/navigationRootLayout';

test('keeps a guarded route commit registered regardless of nominal rail height', async () => {
  const save = jest.fn();
  const cancel = jest.fn();
  let registered: readonly NavigationRouteAction[] = [];
  const compact = {
    placement: 'right' as const,
    reservedRightWidth: 72,
    contentWidth: 400,
    windowHeight: 340,
    railTopInset: 20,
    railBottomInset: 20,
    railRightInset: 12,
    systemBottomInset: 0,
  };
  function Fixture({
    height,
    busy = false,
    name = 'Synthetic.pdf',
    generation = 1,
  }: {
    height: number;
    busy?: boolean;
    name?: string;
    generation?: number;
  }) {
    const { host, actions } = useNavigationPrimaryActionHost('records');
    registered = actions;
    return (
      <NavigationRootLayoutContext.Provider
        value={{ ...compact, windowHeight: height }}
      >
        <NavigationPrimaryActionContext.Provider value={host}>
          <MedicalDocumentReview
            document={{
              id: 'synthetic',
              displayName: name,
              contentHash: `sha256:${'a'.repeat(64)}`,
              sections: [],
            }}
            reviewGeneration={generation}
            busy={busy}
            message={busy ? null : 'Synthetic retry'}
            onSave={save}
            onCancel={cancel}
          />
          {actions.map(action => (
            <Button
              key={action.id}
              title={action.label}
              testID={`dock-${action.id}`}
              disabled={action.disabled}
              onPress={() => action.onPress()}
            />
          ))}
        </NavigationPrimaryActionContext.Provider>
      </NavigationRootLayoutContext.Provider>
    );
  }
  const view = await render(<Fixture height={444} />);
  const original = registered.find(
    action => action.id === 'save-medical-document',
  )!;
  for (const height of [370, 369, 280]) {
    await view.rerender(<Fixture height={height} />);
    expect(screen.getByTestId('dock-save-medical-document')).toBeEnabled();
    expect(
      registered.find(action => action.id === 'save-medical-document'),
    ).toBe(original);
    expect(screen.getByTestId('dock-cancel-medical-document')).toBeEnabled();
    expect(screen.queryByTestId('medical-document-save')).toBeNull();
    expect(screen.queryByTestId('medical-document-cancel')).toBeNull();
  }
  expect(screen.getByText('Synthetic retry')).toBeTruthy();
  await view.rerender(<Fixture height={280} busy />);
  const saveButton = screen.getByTestId('dock-save-medical-document');
  const cancelButton = screen.getByTestId('dock-cancel-medical-document');
  expect(saveButton).toBeDisabled();
  expect(cancelButton).toBeDisabled();
  await fireEvent.press(saveButton);
  await fireEvent.press(cancelButton);
  expect(save).not.toHaveBeenCalled();
  expect(cancel).not.toHaveBeenCalled();
  await view.rerender(
    <Fixture height={280} name="Reselected.pdf" generation={2} />,
  );
  expect(screen.getByText('Reselected.pdf')).toBeTruthy();
  const retired = registered.find(
    action => action.id === 'save-medical-document',
  )!;
  await view.rerender(
    <Fixture height={280} name="Reselected.pdf" generation={3} />,
  );
  const current = registered.find(
    action => action.id === 'save-medical-document',
  )!;
  expect(current.registrationRevision).not.toBe(retired.registrationRevision);
  await act(() => retired.onPress());
  expect(save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('dock-save-medical-document'));
  await fireEvent.press(screen.getByTestId('dock-cancel-medical-document'));
  expect(save).toHaveBeenCalledTimes(1);
  expect(cancel).toHaveBeenCalledTimes(1);
});

test('keeps picker import in the Records body and review actions in the navigation dock', async () => {
  const select = jest.fn();
  const save = jest.fn();
  const cancel = jest.fn();
  // Keep the navigation host mounted to verify that the picker action stays in the body.
  function Fixture({ review }: { review: boolean }) {
    const { host, actions } = useNavigationPrimaryActionHost('records');
    return (
      <NavigationPrimaryActionContext.Provider value={host}>
        {review ? (
          <MedicalDocumentReview
            document={{
              id: 'synthetic',
              displayName: 'Synthetic.pdf',
              contentHash: `sha256:${'a'.repeat(64)}`,
              sections: [],
            }}
            reviewGeneration={1}
            busy={false}
            message={null}
            onSave={save}
            onCancel={cancel}
          />
        ) : (
          <MedicalDocumentImportAction
            opening={false}
            disabled={false}
            onPress={select}
          />
        )}
        <View>
          {actions.map(action => (
            <Button
              key={action.id}
              title={action.label}
              testID={`dock-${action.id}`}
              disabled={action.disabled}
              onPress={() => {
                action.onPress();
              }}
            />
          ))}
        </View>
      </NavigationPrimaryActionContext.Provider>
    );
  }
  const view = await render(<Fixture review={false} />);
  expect(screen.queryByTestId('dock-add-medical-document')).toBeNull();
  await fireEvent.press(screen.getByTestId('records-import-medical-document'));
  expect(select).toHaveBeenCalledTimes(1);
  await view.rerender(<Fixture review />);
  expect(screen.queryByTestId('dock-add-medical-document')).toBeNull();
  await fireEvent.press(screen.getByTestId('dock-cancel-medical-document'));
  expect(cancel).toHaveBeenCalledTimes(1);
  expect(save).not.toHaveBeenCalled();
  await fireEvent.press(screen.getByTestId('dock-save-medical-document'));
  expect(save).toHaveBeenCalledTimes(1);
});

test('keeps the body import button disabled while the picker is opening', async () => {
  const select = jest.fn();
  function Fixture() {
    const { host, actions } = useNavigationPrimaryActionHost('records');
    return (
      <NavigationPrimaryActionContext.Provider value={host}>
        <MedicalDocumentImportAction opening disabled onPress={select} />
        <View>
          {actions.map(action => (
            <Button
              key={action.id}
              title={action.label}
              testID={`dock-${action.id}`}
              disabled={action.disabled}
              onPress={() => action.onPress()}
            />
          ))}
        </View>
      </NavigationPrimaryActionContext.Provider>
    );
  }

  await render(<Fixture />);
  expect(screen.queryByTestId('dock-add-medical-document')).toBeNull();
  const importButton = screen.getByTestId('records-import-medical-document');
  expect(importButton.props.accessibilityRole).toBe('button');
  expect(importButton.props.accessibilityState?.disabled).toBe(true);
  expect(screen.getByText(t('medicalDocument.import.opening'))).toBeTruthy();
  await fireEvent.press(importButton);
  expect(select).not.toHaveBeenCalled();
});

test('tells users that scanned PDFs can be imported from files', async () => {
  await render(
    <MedicalDocumentImportAction
      opening={false}
      disabled={false}
      onPress={jest.fn()}
    />,
  );
  // The full-size action shows the description that compact layouts expose as the hint.
  expect(
    screen.getByText(
      '스캔본을 포함한 PDF 또는 텍스트 파일을 출처와 함께 저장해요.',
    ),
  ).toBeTruthy();
  expect(
    screen.getByRole('button', { name: '파일에서 의료 문서 가져오기' }),
  ).toBeTruthy();
});
