import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Linking } from 'react-native';
import { t } from '../../i18n';
import manifest from '../../nutritionReference/nutritionReferenceManifest.json';
import { SettingsDataSourcesRoute } from '../SettingsDataSourcesRoute';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../navigation', () => ({
  useNavigationLeaveStateRegistration: jest.fn(),
}));

const USE_CONDITION = '이용허락범위 제한 없음 (공공데이터포털)';

test('credits all three providing agencies with versions, the use condition, and notices', async () => {
  await render(<SettingsDataSourcesRoute />);

  expect(screen.getByTestId('settings-data-sources-title')).toHaveTextContent(
    '데이터 출처',
  );
  const attribution = screen.getByTestId('settings-data-sources-attribution');
  expect(within(attribution).getByText(manifest.attribution)).toBeTruthy();
  for (const agency of ['식품의약품안전처', '농촌진흥청', '해양수산부']) {
    expect(attribution).toHaveTextContent(new RegExp(agency));
  }
  expect(attribution).toHaveTextContent(
    new RegExp(`데이터 버전 ${manifest.dataVersion}`),
  );

  const cards = ['dish', 'processed', 'raw'].map(id =>
    screen.getByTestId(`settings-data-source-${id}`),
  );
  expect(cards[0]).toHaveTextContent(
    /전국통합식품영양성분정보\(음식\)표준데이터/,
  );
  expect(cards[0]).toHaveTextContent(/제공기관 식품의약품안전처/);
  expect(cards[0]).toHaveTextContent(/포털 수정일 2026-12-01/);
  expect(cards[1]).toHaveTextContent(
    /전국통합식품영양성분정보\(가공식품\)표준데이터/,
  );
  expect(cards[2]).toHaveTextContent(
    /제공기관 농촌진흥청 국립식량과학원 · 해양수산부 국립수산과학원/,
  );
  for (const card of cards) {
    expect(within(card).getByRole('header')).toBeTruthy();
    expect(within(card).getByText(`이용 조건 ${USE_CONDITION}`)).toBeTruthy();
    expect(card).toHaveTextContent(/오롯에 넣은 음식 [\d,]+건/);
  }

  const notices = screen.getByTestId('settings-data-sources-notices');
  expect(notices).toHaveTextContent(/원본과 다를 수 있어요\./);
  expect(notices).toHaveTextContent(/제공기관은 오롯과 관계가 없어요\./);
  expect(notices).toHaveTextContent(/의료진과 상의해 주세요\./);
});

test('the screen copy is the same text the bundled manifest records', () => {
  expect(manifest.useConditionLabel).toBe(USE_CONDITION);
  expect(t('settings.dataSources.processingNotice')).toBe(
    manifest.processingNotice,
  );
  expect(t('settings.dataSources.affiliationNotice')).toBe(
    manifest.affiliationNotice,
  );
  expect(t('settings.dataSources.referenceNotice')).toBe(
    manifest.referenceNotice,
  );
});

test('opens each original portal page and reports a link that cannot open', async () => {
  const openURL = jest
    .spyOn(Linking, 'openURL')
    .mockResolvedValueOnce(undefined);
  await render(<SettingsDataSourcesRoute />);

  fireEvent.press(
    screen.getByTestId('settings-data-source-processed-original'),
  );
  expect(openURL).toHaveBeenCalledWith(
    'https://www.data.go.kr/data/15100066/standard.do',
  );
  expect(
    screen.queryByTestId('settings-data-source-processed-open-error'),
  ).toBeNull();

  openURL.mockRejectedValueOnce(new Error('blocked'));
  fireEvent.press(screen.getByTestId('settings-data-source-raw-original'));
  // The failure shows inside the card whose link failed, not in another card.
  await waitFor(() =>
    expect(
      screen.getByTestId('settings-data-source-raw-open-error'),
    ).toHaveTextContent(t('settings.dataSources.openOriginalError')),
  );
  expect(
    screen.queryByTestId('settings-data-source-processed-open-error'),
  ).toBeNull();
  openURL.mockRestore();
});
