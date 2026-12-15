jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent:
      require('../../aiFeatures/integration/testSupport/featureServiceFixtures')
        .consent,
    disclosureSheet: null,
  }),
}));
export {};
