// This view fixture controls the separately persisted settings decision; real grant/transport guards have service tests.
export const mockSettingsAuthorize = jest.fn(
  async () => 'authorized' as 'authorized' | 'renewal_required',
);
jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: () => ({
    consent: {
      authorize: mockSettingsAuthorize,
      isAuthorizationCurrent: () => true,
    },
    disclosureSheet: null,
  }),
}));
beforeEach(() => {
  mockSettingsAuthorize.mockReset().mockResolvedValue('authorized');
});
