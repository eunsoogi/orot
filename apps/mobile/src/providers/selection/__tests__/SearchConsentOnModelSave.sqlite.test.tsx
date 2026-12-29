import {
  agreeOnDisclosureSheet,
  openDisclosureFullText,
} from '../../../agent/execution/testSupport/consentSheet';
import { openSavedWebSettingsFixture } from '../testSupport/SavedWebSearchRoundTrip.fixture';
import { literatureToolFixture } from '../testSupport/literatureToolFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { apple } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { publicSearchSettingsPermissions } from '../../../agent/execution/settingsConsentCatalog';
import { providerSelectionStore } from '../keychainSelectionStore';
import type { ProviderSelectionOption } from '../types';

type Fixture = ReturnType<typeof openSavedWebSettingsFixture>;
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const sheets = () => screen.queryAllByTestId('inference-disclosure-sheet');
const places = [
  ['the model choice inside a feature', true],
  ['the model settings', false],
] as const;

async function chooseAndSave(
  fixture: Fixture,
  feature: boolean,
  option?: ProviderSelectionOption,
) {
  await render(fixture.selectionView(feature, option));
  await press('provider-option-0');
  // The page asks nothing itself: no switch, and no text about what is sent.
  expect(
    screen.container.queryAll(node => /Switch/.test(String(node.type))),
  ).toHaveLength(0);
  expect(screen.queryByText(/동의합니다/)).toBeNull();
  expect(sheets()).toHaveLength(0);
  await waitFor(() =>
    expect(screen.getByTestId('provider-selection-confirm')).toBeEnabled(),
  );
  await press('provider-selection-confirm');
  await screen.findByTestId('inference-disclosure-recipient');
}
const stored = (fixture: Fixture) =>
  Promise.all(
    (['model', 'public-web', 'medical-search'] as const).map(domain =>
      fixture.reloaded.read('conversation', domain),
    ),
  );

test.each(places)(
  '%s asks for the searches on the one consent sheet',
  async (_place, feature) => {
    const fixture = openSavedWebSettingsFixture();
    const { search, tool, request } = literatureToolFixture(fixture);
    try {
      await chooseAndSave(fixture, feature);
      expect(sheets()).toHaveLength(1);
      expect(
        screen.getByTestId('inference-disclosure-recipient'),
      ).toHaveTextContent('선택한 ChatGPT 계정, Europe PMC');
      await openDisclosureFullText();
      expect(
        screen.getByTestId('inference-disclosure-scope'),
      ).toHaveTextContent(/공개 웹검색[\s\S]+Europe PMC[\s\S]+의학 문헌/);
      await press('inference-disclosure-cancel');
      expect(await stored(fixture)).toEqual([null, null, null]);
      expect(await providerSelectionStore.load()).toBeNull();
      expect(await tool.search(request)).toEqual({
        status: 'consent_required',
      });
      expect(search).not.toHaveBeenCalled();

      await press('provider-selection-confirm');
      await agreeOnDisclosureSheet();
      await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
      expect(sheets()).toHaveLength(0);
      const [model, web, medical] = await stored(fixture);
      expect(model?.identity.recipient).toBe(fixture.recipient);
      expect(web?.permissions).toEqual([publicSearchSettingsPermissions.web]);
      expect(medical).toMatchObject({
        identity: { recipient: 'Europe PMC' },
        permissions: [publicSearchSettingsPermissions.medical],
      });
      expect(await tool.search(request)).toMatchObject({ items: [] });
      expect(search).toHaveBeenCalledTimes(1);
    } finally {
      fixture.sql.close();
    }
  },
);

test.each(places)(
  '%s stores no web search that the sheet did not name',
  async (_place, feature) => {
    const fixture = openSavedWebSettingsFixture();
    const { provider, ...option } = fixture.execution.selected.option;
    try {
      await chooseAndSave(fixture, feature, {
        ...option,
        modelId: fixture.selection.modelId,
        provider: { ...provider, searchPublicWeb: undefined },
      });
      await openDisclosureFullText();
      expect(
        screen.getByTestId('inference-disclosure-scope'),
      ).not.toHaveTextContent(/공개 웹검색에는/);
      await agreeOnDisclosureSheet();
      await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
      const [model, web, medical] = await stored(fixture);
      expect(model).not.toBeNull();
      expect(web).toBeNull();
      expect(medical).not.toBeNull();
    } finally {
      fixture.sql.close();
    }
  },
);

test.each(places)(
  '%s saves only an on-device model without any consent, and nothing is searched',
  async (_place, feature) => {
    const selection = { providerId: apple.provider.id, modelId: apple.modelId };
    const fixture = openSavedWebSettingsFixture({
      status: 'ready',
      selection,
      option: apple,
      provider: apple.provider,
      modelId: apple.modelId,
      recipient: 'on-device',
      remoteProcessing: false,
    } as never);
    const { search, tool, request } = literatureToolFixture(fixture);
    const refused = async () => {
      expect(await tool.search(request)).toEqual({
        status: 'consent_required',
      });
      expect(search).not.toHaveBeenCalled();
    };
    try {
      await refused();
      await chooseAndSave(fixture, feature, apple);
      await openDisclosureFullText();
      expect(screen.getAllByText('외부 검색 전송 동의').length).toBeGreaterThan(
        0,
      );
      await fireEvent.press(screen.getByText('동의 없이 저장'));
      await waitFor(() => expect(fixture.commit).toHaveBeenCalledTimes(1));
      expect(await providerSelectionStore.load()).toMatchObject(selection);
      expect(await stored(fixture)).toEqual([null, null, null]);
      await refused();
    } finally {
      fixture.sql.close();
    }
  },
);
