import type { OutboundProcessingRequest } from '@orot/agent-runtime';
import { isRemotePlatformImageTarget } from '../../providers/imageInputPort';
import {
  type DirectPhotoOption,
  canDiscloseDirectPhoto,
  isDirectPhotoPair,
} from './directPhotoConsentScope';
import type { SettingsConsentPermission } from './settingsConsentGrant';

/** Only the ordinary integrated review can add these three image uses.
 * A photo sent in Conversation and a meal grant remain separate permissions. */
function imageUse(purpose: string) {
  const scope = Object.freeze({
    purpose,
    policyVersion: 'sent-conversation-jpeg-v1',
    dataCategories: Object.freeze(['sent_conversation_image']),
  });
  return Object.freeze({
    scope,
    permission: Object.freeze({ ...scope, sourceKinds: Object.freeze([]) }),
    // The image transport retains its own ordered, immutable group. No bytes,
    // user text or source handles belong in a cached authorization snapshot.
    payload: Object.freeze({
      messages: Object.freeze([
        Object.freeze({ role: 'user' as const, content: purpose }),
      ]),
    }),
  });
}

export const analysisPhotoUses = Object.freeze({
  daily_report: imageUse('daily_report_image'),
  visit_questions: imageUse('visit_questions_image'),
  possibilities: imageUse('disease_hypotheses_image'),
});
export type AnalysisPhotoKind = keyof typeof analysisPhotoUses;
const uses = Object.values(analysisPhotoUses);
export const analysisPhotoPermissions = Object.freeze(
  uses.map(use => use.permission),
);
export const analysisPhotoUse = (purpose: unknown) =>
  uses.find(use => use.scope.purpose === purpose);

export function isExactAnalysisPhotoPermission(row: SettingsConsentPermission) {
  const use = analysisPhotoUse(row.purpose);
  return (
    !!use &&
    row.policyVersion === use.scope.policyVersion &&
    row.dataCategories.length === 1 &&
    row.dataCategories[0] === use.scope.dataCategories[0] &&
    row.sourceKinds.length === 0
  );
}

export function canDiscloseAnalysisPhoto(option: DirectPhotoOption) {
  return (
    option.privacyBoundary === 'selected-context-remote' &&
    (canDiscloseDirectPhoto(option) ||
      isRemotePlatformImageTarget(
        option.provider.id,
        option.modelId,
        option.provider,
      ))
  );
}

/** The authority proof cannot be replayed for arbitrary text, sources,
 * a peer purpose or a provider without this exact image model. */
export function coversAnalysisPhoto(
  request: OutboundProcessingRequest,
  permissions: readonly SettingsConsentPermission[],
) {
  const scope = request.consentScope;
  const use = analysisPhotoUse(scope?.purpose);
  if (!scope || !use || !request.remoteProcessing) return false;
  return (
    request.payload === use.payload &&
    (isDirectPhotoPair(request.providerId, request.modelId) ||
      isRemotePlatformImageTarget(request.providerId, request.modelId)) &&
    isExactAnalysisPhotoPermission({
      ...scope,
      sourceKinds: request.allowedScope.sourceKinds,
    }) &&
    permissions.some(
      row =>
        row.purpose === scope.purpose && isExactAnalysisPhotoPermission(row),
    )
  );
}
