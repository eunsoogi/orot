import '../../../../test-support/mocks/safeArea';
import '../../../../test-support/mocks/unlockedDevice';
import { render, screen, waitFor } from '@testing-library/react-native';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { EvidenceSourceDetailScreen } from '../EvidenceSourceDetailScreen';
import {
  expectLockedPress,
  expectOpenSourceStays,
} from '../testSupport/expectLockedPress';
import { lockedPhone } from '../testSupport/lockedPhone';
import {
  citationPathNames,
  openCitationPlaces,
} from '../testSupport/visitCitationPlaces';
import { shownLines, shownSource } from '../testSupport/shownSource';
import { editMeal, mealEdits } from '../testSupport/visitMealChanges';

jest.mock('../../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

/** Every model that a person can select. The two of Apple differ in where they
 * run, and the opening knows neither. */
test.each([
  ['apple', 'apple-on-device'],
  ['apple', 'apple-pcc'],
  ['openai-account', 'plan-model'],
  ['openai-api', 'api-model'],
])(
  'an edited meal opens the same way with every model: %s %s',
  async (providerId, modelId) => {
    const app = await openCitationPlaces('meal', { providerId, modelId });
    try {
      await editMeal(app.database, 'slot');
      for (const path of citationPathNames) {
        const view = await app.press(path);
        expect([path, shownSource()]).toEqual([path, 'content']);
        expect(shownLines().slice(1)).toEqual(mealEdits.slot.lines);
        await view.unmount();
      }
    } finally {
      app.close();
    }
  },
);

test.each(citationPathNames)(
  'an edited meal cited by a %s stays shown through a lock and a return',
  async path => {
    const app = await openCitationPlaces('meal');
    const { conversationExecutionNative: native } = jest.requireActual<
      typeof import('../../../ragConversation/conversationExecutionNative')
    >('../../../ragConversation/conversationExecutionNative');
    jest.mocked(conversationExecutionNative).mockImplementation(native);
    const phone = lockedPhone();
    try {
      await editMeal(app.database, 'time');
      const { reference, readSource } = app.paths[path];
      const source = (
        <EvidenceSourceDetailScreen
          reference={reference}
          readSource={readSource}
          onBack={jest.fn()}
        />
      );
      await expectOpenSourceStays(phone, source);
      const view = await render(source);
      await waitFor(() => expect(shownSource()).toBe('content'));
      const shown = JSON.stringify(screen.toJSON());
      await phone.comeBack();
      expect(JSON.stringify(screen.toJSON())).toBe(shown);
      await view.unmount();
      await expectLockedPress(phone, source);
    } finally {
      phone.restore();
      jest.mocked(conversationExecutionNative).mockReset();
      app.close();
    }
  },
);

test('a photo citation keeps what each path said after its deletion', async () => {
  const app = await openCitationPlaces('photo');
  try {
    for (const path of citationPathNames) {
      const view = await app.press(path);
      expect([path, shownSource()]).toEqual([path, 'content']);
      await view.unmount();
    }
    await app.f.remove('1');
    const said: Record<string, string> = {};
    for (const path of citationPathNames) {
      const view = await app.press(path);
      said[path] = shownSource();
      await view.unmount();
    }
    expect(said).toEqual({
      'new question': 'changed',
      'restored card': 'missing',
      'saved question': 'missing',
    });
  } finally {
    app.close();
  }
});

test('another source of a new question still says that it changed', async () => {
  const app = await openCitationPlaces('meal');
  try {
    const { reference: meal, readSource } = app.paths['new question'];
    const reference = app.register(
      {
        ...app.cited,
        sourceId: appointment.id,
        evidenceId: appointment.id,
        locator: { kind: 'structured_record', recordId: appointment.id },
      },
      async () => false,
    );
    expect(reference).not.toEqual(meal);
    const view = await render(
      <EvidenceSourceDetailScreen
        reference={reference}
        readSource={readSource}
        onBack={jest.fn()}
      />,
    );
    await waitFor(() => expect(shownSource()).toBe('changed'));
    await view.unmount();
  } finally {
    app.close();
  }
});
