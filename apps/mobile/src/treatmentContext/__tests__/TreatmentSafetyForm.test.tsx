import { fireEvent, render, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import { TreatmentSafetyForm } from '../TreatmentSafetyForm';

test('preserves native decimal input identity, exact pending values and explicit submission', async () => {
  const onSubmit = jest.fn();
  const view = await render(
    <TreatmentSafetyForm onSubmit={onSubmit} allowSave />,
  );
  const systolic = screen.getByLabelText(t('treatmentSafety.systolic'));
  const diastolic = screen.getByLabelText(t('treatmentSafety.diastolic'));
  for (const field of [systolic, diastolic]) {
    expect(field).toHaveProp('keyboardType', 'decimal-pad');
    expect(field).toHaveProp('editable', true);
  }
  await fireEvent.changeText(systolic, '126,5');
  await fireEvent.changeText(diastolic, '74.25');
  expect(onSubmit).not.toHaveBeenCalled();
  await view.rerender(
    <TreatmentSafetyForm onSubmit={onSubmit} allowSave disabled />,
  );
  expect(screen.getByLabelText(t('treatmentSafety.systolic'))).toBe(systolic);
  expect(systolic).toHaveProp('editable', false);
  expect(systolic).toHaveDisplayValue('126,5');
  expect(diastolic).toHaveDisplayValue('74.25');
  expect(
    screen.getByRole('button', { name: t('treatmentSafety.confirm') }),
  ).toBeDisabled();
  await view.rerender(<TreatmentSafetyForm onSubmit={onSubmit} allowSave />);
  await fireEvent.press(
    screen.getByRole('button', { name: t('treatmentSafety.confirm') }),
  );
  expect(onSubmit).toHaveBeenCalledTimes(1);
  expect(onSubmit).toHaveBeenLastCalledWith(
    expect.objectContaining({
      readingContext: 'current_measurement',
      readings: [
        expect.objectContaining({
          systolicMmHg: 126.5,
          diastolicMmHg: 74.25,
          unit: 'mmHg',
          source: 'user_entered_current_measurement',
        }),
      ],
    }),
    false,
    undefined,
  );
});
