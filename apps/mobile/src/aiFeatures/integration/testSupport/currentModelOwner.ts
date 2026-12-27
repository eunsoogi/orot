/** The app's proof for a selected model that stays current throughout. */
export function currentModelOwner(model: {
  readonly providerId: string;
  readonly modelId: string;
}) {
  return {
    ...model,
    current: () => true,
    recheck: async () => true,
    watch: () => () => {},
  };
}
