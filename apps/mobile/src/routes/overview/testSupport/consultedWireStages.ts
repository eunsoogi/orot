export const consultedWirePhases = {
  result: ['read', 'write'],
  'stock-sparse-reported-advice': ['read', 'write'],
  'stock-rich': ['read', 'write'],
  'stock-unbound-facts': ['read', 'write', 'repair'],
  'stock-unsupported-focus': ['read', 'write', 'repair'],
  'legacy-result': ['scout', 'callback', 'read', 'retire', 'write'],
  'stock-no-observations': ['read', 'scout'],
  'stock-final-refusal': ['read', 'write'],
  'stock-native-assets-lost': ['read', 'write'],
  'stock-native-assets-retired': ['read', 'write'],
  'stock-native-overflow': ['read', 'write'],
  'stock-retired-before-read': ['read'],
  'stock-retired-after-read': ['read'],
  'stock-retired-during-write': ['read', 'write'],
  'unsolicited-period': ['scout', 'callback', 'cancel'],
  deadline: ['scout', 'callback', 'read', 'retire'],
  'sdk-refusal': ['scout', 'sdk-refusal'],
  'final-refusal': ['scout', 'callback', 'read', 'retire', 'write'],
  'no-observed-facts': ['scout', 'callback', 'read', 'retire', 'scout'],
  'revoked-before-write': ['scout', 'callback', 'read', 'retire'],
} satisfies Record<string, readonly string[]>;

export type ConsultedWireMode = keyof typeof consultedWirePhases;
/** A step that starts after the model choice ended. It reaches no model. */
const refusedConsultedStage: Partial<
  Record<ConsultedWireMode, readonly string[]>
> = {
  'stock-retired-before-read': ['write'],
  'stock-retired-after-read': ['write'],
  'stock-retired-during-write': ['repair'],
  'revoked-before-write': ['write'],
};
export const consultedWireModes = Object.keys(
  consultedWirePhases,
) as ConsultedWireMode[];

/** Every step that starts, also the one the ended model choice refuses. */
export const expectedConsultedStages = (
  mode: ConsultedWireMode,
): readonly string[] => [
  ...consultedWirePhases[mode],
  ...(refusedConsultedStage[mode] ?? []),
];
