import { createEuropePmcEvidenceSearchTool } from '@orot/agent-runtime';
import { publicMedicalQueryConsent } from '../../../agent/execution/publicMedicalQueryConsent';
import { createSettingsConsentAuthorization } from '../../../agent/execution/settingsConsentAuthorization';
import { SETTINGS_CONSENT_CATALOG_VERSION } from '../../../agent/execution/settingsConsentCatalog';
import { resolveSettingsConsentOwner } from '../../../agent/execution/settingsConsentOwner';
import type { openSavedWebSettingsFixture } from './SavedWebSearchRoundTrip.fixture';

/** The literature tool behind the consent that the settings store. Only the network is
 * synthetic, so `search` counts what would leave the device. */
export function literatureToolFixture({
  reloaded,
}: Pick<ReturnType<typeof openSavedWebSettingsFixture>, 'reloaded'>) {
  const search = jest.fn(async () => ({ status: 'empty' as const }));
  const consent = createSettingsConsentAuthorization({
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    resolveOwner: resolveSettingsConsentOwner,
    readGrant: reloaded.read,
  });
  const tool = createEuropePmcEvidenceSearchTool({
    consent: publicMedicalQueryConsent(consent),
    service: { search },
  });
  const { signal } = new AbortController();
  const request = {
    operationRunId: 'synthetic-literature',
    operationKey: 'paper-search',
    input: { query: 'sleep randomized review' },
    allowedScope: { sourceKinds: ['external_medical' as const] },
    maxPayloadBytes: 2048,
    resultLimit: 2,
    signal,
  };
  return { search, tool, request, signal };
}
