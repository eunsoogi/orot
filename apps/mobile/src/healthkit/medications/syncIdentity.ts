export { nonEmpty, preserveIngestedAt } from '../syncRecordSupport';

/** Prefixes HealthKit identifiers so imported records cannot collide with user-authored IDs. */
export function medicationDefinitionId(conceptIdentifier: string): string {
  return 'healthkit-medication:' + conceptIdentifier;
}

export function doseEventId(sampleIdentifier: string): string {
  return 'healthkit-dose-event:' + sampleIdentifier.toLowerCase();
}
