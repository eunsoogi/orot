import { wholeSettingsFixture } from '../testSupport/wholeSettingsFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { calendarModelStore } from '../../calendarModelSettings/calendarModelStore';
import {
  resetInferenceConsentReceipts,
  withdrawOverseasTransfer,
} from '../../storage/inferenceConsentStorage';
import { unifiedConsentChoicesStore } from '../../storage/unifiedConsentChoices';
import { dayText, menuText } from '../testSupport/mealPhotoConsentTexts';
import {
  namedRecipients,
  saveModels,
  settle,
} from '../testSupport/modelSettingsPage';

// The gate reads its real store here, not the shared "already selected" setup.
jest.mock('../../agent/execution/overseasTransferSelection', () =>
  jest.requireActual('../../agent/execution/overseasTransferSelection'),
);

const sheets = () => screen.queryAllByTestId('inference-disclosure-sheet');
const nothing = {
  conversation: null,
  calendar: null,
  voice: null,
  'voice-responses': null,
  literature: null,
  photos: 0,
};
const everything = {
  conversation: 'Anthropic Claude API',
  calendar: 'Anthropic Claude API',
  voice: 'OpenAI Live API',
  'voice-responses': 'OpenAI Responses (Live)',
  literature: 'Europe PMC',
  // The day sorting model and the menu model have a receipt each.
  photos: 2,
};
let f: Awaited<ReturnType<typeof wholeSettingsFixture>>;
beforeAll(async () => {
  f = await wholeSettingsFixture();
});
beforeEach(async () => {
  await f.reset();
  await resetInferenceConsentReceipts();
  await withdrawOverseasTransfer();
});
afterAll(() => f.end());

async function openMenuSave() {
  const claude = await f.connect('anthropic-api');
  const gemini = await f.connect('gemini-api');
  await f.withoutConsents(claude, gemini);
  expect(await f.stored()).toEqual(nothing);
  const view = await f.choosePanel('menu', gemini);
  await f.confirm();
  const text = await f.shownText();
  return { claude, gemini, view, text };
}
const saved = async () => {
  await waitFor(() => expect(screen.queryByTestId(saveModels)).toBeNull());
  await settle();
  expect(sheets()).toHaveLength(0);
};

test('one save asks for every missing consent on one sheet, and no other save asks again', async () => {
  const { claude, gemini, view, text } = await openMenuSave();
  expect(sheets()).toHaveLength(1);
  // In the order of the sections, not of the save.
  expect(namedRecipients()).toEqual([
    'Anthropic API',
    'Europe PMC',
    'Google Cloud API',
    'OpenAI Responses (Live)',
    'OpenAI Live API',
  ]);
  for (const part of [
    menuText('Google Cloud API', 'Gemini Meal'),
    dayText('Anthropic API', 'Claude Meal'),
    '캘린더 일정 제목과 시간을 전송합니다',
    '의학 문헌 검색어만 전송합니다',
  ])
    expect(text).toContain(part);
  await f.allow();
  await saved();
  await view.unmount();
  // One tap, and still a record of its own for every model and scope.
  expect(await f.stored()).toEqual(everything);
  // A choice stored for this version still counts: new words in a notice ask nobody.
  expect(
    (
      await f.database.execute(
        'SELECT notice_version, overseas_transfer FROM unified_consent_choices',
      )
    ).rows,
  ).toEqual([{ notice_version: '2026-12-31-draft-4', overseas_transfer: 1 }]);

  const day = await f.choosePanel('diet', claude);
  await f.confirm();
  await saved();
  await day.unmount();
  const menu = await f.choosePanel('menu', gemini);
  await f.confirm();
  await saved();
  await menu.unmount();
  const conversation = await f.chooseConversation(claude);
  await f.confirm();
  await waitFor(() => expect(conversation.saved).toHaveBeenCalledTimes(1));
  expect(sheets()).toHaveLength(0);
  await conversation.view.unmount();
  const voice = await f.pressVoiceSave();
  await waitFor(() => expect(voice.saved).toHaveBeenCalledTimes(1));
  expect(sheets()).toHaveLength(0);
  await voice.view.unmount();
  expect(await f.stored()).toEqual(everything);
  expect(f.requests).toEqual([]);
});

test('the voice save names the other sections on its one sheet', async () => {
  const { view } = await openMenuSave();
  await f.cancel();
  await view.unmount();
  const voice = await f.pressVoiceSave();
  await f.sheet();
  expect(sheets()).toHaveLength(1);
  expect(new Set(namedRecipients()).size).toBe(5);
  await f.allow();
  await waitFor(() => expect(voice.saved).toHaveBeenCalledTimes(1));
  await settle();
  expect(sheets()).toHaveLength(0);
  await voice.view.unmount();
  expect(await f.stored()).toEqual(everything);
});

test('cancelling stores nothing, and nothing is sent', async () => {
  const { view } = await openMenuSave();
  await f.cancel();
  await settle();
  expect(await f.stored()).toEqual(nothing);
  await view.unmount();
  await f.addMeal('cancelled');
  expect(await f.findMenu('cancelled', 'manual')).toBe('consent_required');
  expect(await f.sortDay()).toEqual([]);
  expect(f.requests).toEqual([]);
});

test('a model saved after the sheet opened is not part of what was agreed to', async () => {
  const { gemini, view } = await openMenuSave();
  await calendarModelStore.save({
    providerId: gemini.provider.id,
    modelId: gemini.modelId,
  });
  await f.allow();
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(await calendarModelStore.loadStrict()).toMatchObject({
    modelId: gemini.modelId,
  });
  expect(await f.stored()).toEqual({ ...everything, calendar: null });
  await view.unmount();
});

test('a part that cannot be stored sends nothing, and the next save asks only for it', async () => {
  const { view } = await openMenuSave();
  await f.database.execute(
    `CREATE TRIGGER refuse_calendar BEFORE INSERT ON settings_inference_grants
     WHEN NEW.slot = 'calendar'
     BEGIN SELECT RAISE(ABORT, 'disk full'); END`,
  );
  await f.allow();
  expect(await screen.findByRole('alert')).toBeTruthy();
  await f.database.execute('DROP TRIGGER refuse_calendar');
  expect(await f.stored()).toEqual({ ...everything, calendar: null });
  // The overseas choice comes last, so the stored ones do not count yet.
  expect(await unifiedConsentChoicesStore.read()).toMatchObject({
    overseasTransfer: false,
  });
  expect(await f.sortDay()).toEqual([]);
  expect(f.requests).toEqual([]);
  // Selected in the privacy settings, it leaves one consent missing.
  await unifiedConsentChoicesStore.choose({ overseasTransfer: true });
  await f.confirm();
  await f.sheet();
  expect(namedRecipients()).toEqual(['Anthropic API']);
  expect(screen.getByTestId('inference-disclosure-scope')).toHaveTextContent(
    /^.*캘린더 일정 제목과 시간을 전송합니다\.$/,
  );
  await f.allow();
  await saved();
  expect(await f.stored()).toEqual(everything);
  await view.unmount();
});
