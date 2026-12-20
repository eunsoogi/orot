import { apiKeyProviders } from './apiKeyProviderRegistry';
import {
  geminiDecisionsProvider,
  isGenericGeminiSelection,
} from './closedDecisions/identity';

export const classifiedCatalogProvider = geminiDecisionsProvider;
export const needsClosedCatalogChoice = isGenericGeminiSelection;

/** Display names for the public API operations actually used by the adapters. */
export const apiKeyPublicModelFamilies = apiKeyProviders.map(
  ({ id, displayName }) => ({
    id,
    label:
      id === 'anthropic-api'
        ? 'Anthropic API (Messages)'
        : id === geminiDecisionsProvider
          ? 'Google Cloud API (Generate Content)'
          : displayName,
  }),
);
