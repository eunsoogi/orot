import type { FeatureVendorEntry } from './featureVendorPending';

/**
 * Feature files that keep vendor provider ids as documented consent and app-data
 * policy (planning decisions on the feature boundary). Only these named files under
 * `agent/execution/` may be `policy`; the boundary check enforces path and name.
 * Each value is the reason and the exact vendor dependencies of that file.
 */
const appData =
  'Planning-owned lists of providers that may take part in app-data writes and reads.';
const recipient =
  'Names the exact consent recipient of each existing provider; wording stays fixed.';
const credential =
  'Binds each existing provider to the account credential that owns its grants.';
const disclosure =
  'Presents the selected provider in the consent disclosure for the account that owns it.';
const photo =
  'Decides which provider and model pairs may receive photos under a photo grant.';
const jointCalendar =
  'Picks the credential owner of each party before a joint calendar consent review.';
const catalog =
  'Lists the permission scopes each provider would ask for; listing grants nothing.';
const review =
  'Builds the reviewed disclosure and credential owner before a settings consent save.';

export const featureVendorPolicy: Readonly<Record<string, FeatureVendorEntry>> =
  {
    'agent/execution/InferenceDisclosureModalPanel.tsx': [
      disclosure,
      'id:chatgpt-plan:=1',
    ],
    'agent/execution/appDataModelAllowlist.ts': [
      appData,
      '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PROVIDER_ID=2 id:chatgpt-plan:=1 providers/apple#appleFoundationModelsProvider',
    ],
    'agent/execution/directPhotoConsentScope.ts': [
      photo,
      'id:chatgpt-plan:=1 providers/directPhotoPort#directPhotoPort',
    ],
    'agent/execution/prepareJointCalendarReview.ts': [
      jointCalendar,
      'id:chatgpt-plan:=1 id:openai-api-decisions=1',
    ],
    'agent/execution/settingsConsentCatalog.ts': [
      catalog,
      'id:chatgpt-plan:=1',
    ],
    'agent/execution/settingsConsentCredential.ts': [
      credential,
      '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2 id:chatgpt-plan:=2 id:openai-api-decisions=1 providers/openai#* providers/selection/privateCloudCompute#APPLE_PCC_PROVIDER_ID',
    ],
    'agent/execution/settingsConsentRecipient.ts': [
      recipient,
      '@orot/provider-apple#APPLE_PROVIDER_ID id:APPLE_PCC_PROVIDER_ID=2 id:APPLE_PROVIDER_ID=2 id:chatgpt-plan:=1 id:openai-api-decisions=1 providers/selection/privateCloudCompute#APPLE_PCC_PROVIDER_ID',
    ],
    'agent/execution/useModelSettingsReview.ts': [
      review,
      'id:chatgpt-plan:=1 id:openai-api-decisions=1',
    ],
  };
