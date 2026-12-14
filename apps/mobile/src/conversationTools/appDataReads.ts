/** Core app-local read identities. A feature supplies its own bounded handler,
 * never a grant from another feature. Composer-only inputs and outbound search
 * are deliberately outside this catalog. */
export const appDataReads = Object.freeze({
  health: 'local-health-context',
  personal: 'local-personal-records',
  memory: 'local-reviewed-memory',
  documents: 'local-medical-documents',
  generated: 'local-generated-artifacts',
  conversation: 'local-conversation-artifacts',
  research: 'local-research-artifacts',
  personalSource: 'artifact-personal-source',
  memorySource: 'artifact-reviewed-memory-source',
} as const);
