export class InvalidEncounterCandidates extends Error {}

const requestFailureName = 'EncounterRequestFailed';
/** The request ended without a usable answer while its transcript stayed
 * current. A stopped short review stores this name, so keep it stable. */
export class EncounterRequestFailed extends Error {
  readonly name = requestFailureName;
}

/** Recognize the stored form of that error; storage keeps only its name and text. */
export const isStoredEncounterRequestFailure = (value: unknown) =>
  typeof value === 'object' &&
  value !== null &&
  'name' in value &&
  value.name === requestFailureName;
