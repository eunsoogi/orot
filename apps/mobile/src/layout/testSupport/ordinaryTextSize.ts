import { Dimensions } from 'react-native';

/** Jest's window has twice the ordinary text size. Import this for frames at the
 * ordinary size; the change stays in the test file that imports it. */
Dimensions.set({
  window: { ...Dimensions.get('window'), fontScale: 1 },
  screen: Dimensions.get('screen'),
});
