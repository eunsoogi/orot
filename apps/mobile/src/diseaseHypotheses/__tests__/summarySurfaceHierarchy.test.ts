import { styles } from '../DiseaseHypothesesScreen.styles';
import { appColors, appColorPalettes } from '../../layout/appColors';

test('saved summary results use a filled surface distinct from the page canvas', () => {
  // An outline alone did not distinguish these cards from the light canvas.
  expect(styles.card.backgroundColor).toEqual(appColors.surface);
  expect(styles.card.borderWidth).toBe(0);
  for (const palette of Object.values(appColorPalettes)) {
    expect(palette.surface).not.toBe(palette.background);
  }
});
