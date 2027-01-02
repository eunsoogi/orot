import { Dimensions } from 'react-native';
// Native plot views use the repository's existing native host adapter. This fixture only fixes viewport size.

beforeEach(() => {
  Dimensions.set({
    window: { width: 390, height: 844, scale: 3, fontScale: 1 },
  });
});
export {};
