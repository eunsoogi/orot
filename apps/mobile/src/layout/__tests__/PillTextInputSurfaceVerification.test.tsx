import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { AppState, Dimensions, StyleSheet } from 'react-native';
import AppointmentForm from '../../appointments/AppointmentForm';
import { MealEntryNutrientFields } from '../../diet/MealEntryNutritionFields';
import { MealFoodAmountField } from '../../diet/MealFoodAmountField';
import ManualHistoryForm from '../../manualHistory/ManualHistoryForm';
import { ApiKeyEntryForm } from '../../providers/apiKey/ApiKeyEntryForm';
import { ConversationA2UIComposedChoice } from '../../ragConversation/ConversationA2UIComposedChoice';
import {
  ConversationA2UIComposedControl,
  ConversationA2UIComposedOwner,
} from '../../ragConversation/ConversationA2UIComposedControl';
import TranscriptCorrectionEditor from '../../transcription/TranscriptCorrectionEditor';
import { TreatmentSafetyForm } from '../../treatmentContext/TreatmentSafetyForm';
import { appColors } from '../appColors';
import { appRadii } from '../appRadii';
import { PillTextInput } from '../PillTextInput';

const noop = () => undefined;
const noopAsync = async () => undefined;
const pillIds = [
  'appointment-clinic-pill',
  'appointment-date-pill',
  'appointment-time-pill',
  'appointment-note-pill',
  'diet-food-amount-pill',
  'provider-openai-key-pill',
  'transcript-edit-field-1',
] as const;

function setViewport(width: number, height: number, fontScale: number) {
  const metrics = { width, height, scale: 3, fontScale };
  Dimensions.set({ window: metrics, screen: metrics });
}

afterEach(() => {
  setViewport(390, 844, 1);
  jest.restoreAllMocks();
});

test('PillTextInput and A2UI inputs inherit semantic placeholder contrast', async () => {
  const owns = () => true;
  await render(
    <ConversationA2UIComposedOwner.Provider
      value={{ surface: 'surface-1', current: owns }}
    >
      <PillTextInput testID="default-placeholder" placeholder="기본 안내" />
      <PillTextInput
        testID="custom-placeholder"
        placeholder="강조 안내"
        placeholderTextColor={appColors.primaryText}
      />
      <ConversationA2UIComposedChoice
        control={{
          kind: 'choice',
          id: 'c1',
          label: '증상 선택',
          multiple: false,
          chips: false,
          filterable: true,
          options: [{ label: '두통', value: 'headache' }],
        }}
        owns={owns}
      />
      <ConversationA2UIComposedControl
        control={{
          kind: 'text',
          id: 't1',
          label: '메모',
          placeholder: '세부 내용 입력',
          multiline: true,
        }}
      />
    </ConversationA2UIComposedOwner.Provider>,
  );
  expect(screen.getByTestId('default-placeholder')).toHaveProp(
    'placeholderTextColor',
    appColors.secondary,
  );
  expect(screen.getByTestId('custom-placeholder')).toHaveProp(
    'placeholderTextColor',
    appColors.primaryText,
  );
  const filterPill = screen.getByTestId('a2ui-choice-filter-pill');
  const textPill = screen.getByTestId('a2ui-composed-text-pill');
  expect(filterPill).toHaveStyle({ borderRadius: appRadii.full });
  expect(textPill).toHaveStyle({ borderRadius: appRadii.full });
  expect(within(filterPill).getByLabelText(/증상 선택/)).toHaveProp(
    'placeholderTextColor',
    appColors.secondary,
  );
  expect(within(textPill).getByLabelText('메모')).toHaveProp(
    'placeholderTextColor',
    appColors.secondary,
  );
});

test.each([
  ['compact', 390, 844, 1],
  ['compact-large-text', 390, 844, 2],
  ['duo-split', 744, 1133, 1],
  ['duo-expanded-large-text', 1024, 768, 2],
] as const)(
  'non-composer forms keep borderless pills, companions, and editing at %s',
  async (_profile, width, height, fontScale) => {
    setViewport(width, height, fontScale);
    const onClinic = jest.fn();
    const onTranscript = jest.fn();
    await render(
      <>
        <AppointmentForm
          editing={false}
          clinicLabel="내과"
          date="2026-12-22"
          time="10:30"
          note="초진"
          saving={false}
          onClinicLabelChange={onClinic}
          onDateChange={noop}
          onTimeChange={noop}
          onNoteChange={noop}
          onSave={noop}
          onClose={noop}
        />
        <MealFoodAmountField
          label="섭취량"
          value="150"
          onChangeText={noop}
          unit="g"
          unitOptions={[
            { value: 'portion', label: '인분' },
            { value: 'g', label: 'g' },
          ]}
          onUnitChange={noop}
        />
        <MealEntryNutrientFields
          keys={['energyKcal', 'proteinG']}
          values={{ energyKcal: '320', proteinG: '24' }}
          disabled={false}
          onChange={noop}
        />
        <ApiKeyEntryForm
          provider="OpenAI"
          testID="provider-openai"
          disabled={false}
          busy={false}
          onSubmit={noopAsync}
          onCancel={noop}
        />
        <TranscriptCorrectionEditor
          ordinal={1}
          busy={false}
          draft="초기 전사"
          onChange={onTranscript}
          onSave={noopAsync}
          onCancel={noop}
        />
        <TreatmentSafetyForm onSubmit={noop} />
      </>,
    );
    for (const id of pillIds) {
      const shell = screen.getByTestId(id);
      expect(shell).toHaveStyle({ borderRadius: appRadii.full, minHeight: 44 });
      expect(StyleSheet.flatten(shell.props.style).borderWidth).toBeUndefined();
    }
    expect(screen.getByTestId('diet-food-unit-select')).toBeTruthy();
    const keyInput = screen.getByTestId('provider-openai-key');
    for (const [prop, val] of [
      ['secureTextEntry', true],
      ['autoCapitalize', 'none'],
      ['autoCorrect', false],
      ['autoComplete', 'off'],
      ['textContentType', 'none'],
    ] as const) {
      expect(keyInput).toHaveProp(prop, val);
    }
    expect(screen.getByTestId('provider-openai-connect')).toBeTruthy();
    expect(screen.getByTestId('provider-openai-cancel')).toBeTruthy();
    await fireEvent.changeText(
      screen.getByTestId('appointment-clinic-input'),
      '가정의학과',
    );
    expect(onClinic).toHaveBeenCalledWith('가정의학과');
    await fireEvent.changeText(
      screen.getByTestId('transcript-input-1'),
      '수정 전사',
    );
    expect(onTranscript).toHaveBeenCalledWith('수정 전사');
  },
);

test('typed drafts stay visible and editable across AppState transitions', async () => {
  const listeners: Array<(state: string) => void> = [];
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_t, handler) => {
    listeners.push(handler as (state: string) => void);
    return { remove: jest.fn() };
  });
  await render(
    <>
      <ManualHistoryForm
        isCorrection={false}
        saving={false}
        onDraftChange={noop}
        onSave={noopAsync}
        onClose={noop}
      />
      <ApiKeyEntryForm
        provider="OpenAI"
        testID="appstate-openai"
        disabled={false}
        busy={false}
        onSubmit={noopAsync}
      />
    </>,
  );
  const title = screen.getByTestId('manual-history-title-input');
  const details = screen.getByTestId('manual-history-details-input');
  const key = screen.getByTestId('appstate-openai-key');
  await fireEvent.changeText(title, '고혈압 진단');
  await fireEvent.changeText(details, '아침 혈압 135/85');
  await fireEvent.changeText(key, 'sk-synthetic-draft');
  await act(async () => {
    for (const next of ['inactive', 'background', 'active']) {
      for (const listener of listeners) listener(next);
    }
  });
  expect(title).toHaveDisplayValue('고혈압 진단');
  expect(details).toHaveDisplayValue('아침 혈압 135/85');
  expect(key).toHaveDisplayValue('sk-synthetic-draft');
  expect(title).toHaveProp('editable', true);
});
