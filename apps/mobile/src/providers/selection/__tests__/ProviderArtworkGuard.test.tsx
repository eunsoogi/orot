import { render } from '@testing-library/react-native';
import { requireNativeComponent, View } from 'react-native';
import { AppSymbol } from '../../../layout/AppSymbol';
import { appColors } from '../../../layout/appColors';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from '../../../layout/iconSizing';
import { providerSettingsStyles } from '../../../layout/providerSettingsPresentation';
import {
  expectNoProviderArtwork,
  expectOnlyKeyTiles,
} from '../../../../test-helpers/providerKeyTiles';

const SyntheticSvg = requireNativeComponent('RNSVGSvgView');
const SyntheticSource = requireNativeComponent<{
  source: readonly { uri: string }[];
}>('SyntheticArtworkSource');

test('the guard rejects native SVG beside a tile without loading artwork', async () => {
  await render(
    <View testID="surface">
      <SyntheticSvg />
    </View>,
  );
  expect(() => expectNoProviderArtwork('surface')).toThrow();
});

test('the guard rejects inline image source data on a non-Image host', async () => {
  await render(
    <View testID="surface">
      <SyntheticSource source={[{ uri: 'data:image/svg+xml,%3Csvg%2F%3E' }]} />
    </View>,
  );
  expect(() => expectNoProviderArtwork('surface')).toThrow();
});

test.each([
  [COMPACT_APP_SYMBOL_POINT_SIZE + 1, appColors.primary],
  [COMPACT_APP_SYMBOL_POINT_SIZE, appColors.primaryAction],
])('the key guard rejects point size or color drift', async (size, color) => {
  await render(
    <View testID="surface">
      <View style={providerSettingsStyles.icon}>
        <AppSymbol name="key.fill" size={size} color={color} />
      </View>
    </View>,
  );
  expect(() => expectOnlyKeyTiles('surface', 1)).toThrow();
});
