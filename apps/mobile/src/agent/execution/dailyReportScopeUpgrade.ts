import { t } from '../../i18n';
import { apiKeyRecipientDisplayName } from '../../providers/apiKey/apiKeyProviderRegistry';
import {
  dailyReportExtendedPermissionsToAppend,
  grantCoversExtendedDailySummary,
  grantCoversLegacyDailySummary,
} from './dailyReportExtendedPermissions';
import { createDailyReportScopeDeclineStore } from './dailyReportScopeDeclineStore';
export { createDailyReportScopeDeclineStore } from './dailyReportScopeDeclineStore';
import {
  openSavedConversationGrantEditor,
  productionConversationGrantEditorServices,
  type ConversationGrantEditorServices,
} from './savedConversationGrantEditor';
import {
  disclosedInformation,
  disclosedModelName,
  type SettingsDisclosureSummary,
} from './settingsDisclosureSummary';

export type DailyReportScopeUpgradeServices =
  ConversationGrantEditorServices & {
    readonly declineStore?: () => Promise<
      ReturnType<typeof createDailyReportScopeDeclineStore>
    >;
  };

const productionServices: DailyReportScopeUpgradeServices = {
  ...productionConversationGrantEditorServices,
  declineStore: async () =>
    createDailyReportScopeDeclineStore(
      await (
        await import('../../storage/secureDatabase')
      ).openLocalAgentMemoryDatabase(),
    ),
};

export type DailyReportScopeUpgradeCheck =
  | { readonly status: 'proceed' }
  | {
      readonly status: 'prompt';
      readonly summary: SettingsDisclosureSummary;
      readonly isCurrent: () => boolean;
      readonly isRequestCurrent: () => boolean;
      readonly subscribe: (listener: () => void) => () => void;
      readonly approve: (stillCurrent: () => boolean) => Promise<boolean>;
      readonly decline: (stillCurrent: () => boolean) => Promise<boolean>;
    };

/** Checks whether the current cloud conversation grant holds an older v2
 * Daily Summary scope without v3 and has not been declined. Never asks for
 * on-device models, already-upgraded grants, or previously declined grants. */
export async function checkDailyReportScopeUpgrade(
  signal: AbortSignal,
  services: DailyReportScopeUpgradeServices = productionServices,
): Promise<DailyReportScopeUpgradeCheck> {
  const editor = await openSavedConversationGrantEditor(signal, services);
  if (
    !editor ||
    editor.searchFault ||
    !grantCoversLegacyDailySummary(editor.model.permissions) ||
    grantCoversExtendedDailySummary(editor.model.permissions)
  )
    return { status: 'proceed' };
  const declines = services.declineStore
    ? await services.declineStore()
    : undefined;
  if (
    !editor.isCurrent() ||
    (declines && (await declines.isDeclined(editor.owner.identity)))
  )
    return { status: 'proceed' };
  const toAppend = dailyReportExtendedPermissionsToAppend(
    editor.model.permissions,
  );
  if (!toAppend.length || !editor.isCurrent()) return { status: 'proceed' };
  const summary: SettingsDisclosureSummary = {
    providerId: editor.saved.providerId,
    modelId: editor.saved.modelId,
    recipient: editor.recipient,
    title: t('modelSettings.dailySummaryUpgradeTitle'),
    subtitle: '',
    ...disclosedInformation([
      {
        kind: 'daily-summary',
        text: t('modelSettings.consentDailySummaryData', {
          recipient: apiKeyRecipientDisplayName(editor.recipient),
          model: disclosedModelName(editor.saved.modelId),
        }),
      },
    ]),
    notice: t('modelSettings.dailySummaryUpgradeNote'),
    approveLabel: t('modelSettings.dailySummaryUpgradeApprove'),
    cancelLabel: t('modelSettings.dailySummaryUpgradeDecline'),
  };
  return {
    status: 'prompt',
    summary,
    isCurrent: editor.isCurrent,
    isRequestCurrent: editor.requestCurrent,
    subscribe: editor.subscribe,
    // Keep all earlier rows unchanged and append the new v3 rows after them.
    approve: stillCurrent =>
      editor.commitPermissions(
        [...editor.model.permissions, ...toAppend],
        stillCurrent,
      ),
    async decline(stillCurrent) {
      if (!editor.isCurrent() || !stillCurrent()) return false;
      if (declines) await declines.recordDecline(editor.owner.identity);
      return editor.isCurrent() && stillCurrent();
    },
  };
}
