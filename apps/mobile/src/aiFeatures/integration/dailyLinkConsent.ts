import { confirmDialog } from '../../ui/confirmDialog';
import { appDataReads as r } from '../../conversationTools/appDataReads';
import { t } from '../../i18n';
import type { DailyLinkName } from './dailyLinkedSource';

// This marker allows the direct report screen to ask. It never grants a
// read, crosses JSON recovery, or follows an ordinary conversation request.
const prompts = new WeakSet<object>();
export function interactiveDailyMode<T extends object>(mode: T) {
  prompts.add(mode);
  return mode;
}
export function consumeDailyPrompt(mode: object) {
  return prompts.delete(mode);
}

const labels = {
  [r.memory]: 'dailyReport.link.memory',
  [r.generated]: 'dailyReport.link.summary',
  [r.conversation]: 'dailyReport.link.conversation',
  [r.research]: 'dailyReport.link.research',
  [r.personalSource]: 'dailyReport.link.personalSource',
  [r.memorySource]: 'dailyReport.link.memorySource',
} as const;
export type DailyLinkPromptProgress = {
  readonly current: number;
  readonly max: number;
};

/** Prompts once for a single linked-data domain with progress context. */
export async function askDailyLink(
  name: DailyLinkName,
  signal: AbortSignal,
  progress?: DailyLinkPromptProgress,
): Promise<boolean> {
  try {
    return await confirmDialog({
      title: progress
        ? t('dailyReport.link.titleStep', {
            current: progress.current,
            max: progress.max,
          })
        : t('dailyReport.link.title'),
      message: t('dailyReport.link.detail', { source: t(labels[name]) }),
      cancelLabel: t('dailyReport.link.deny'),
      confirmLabel: t('dailyReport.link.allow'),
      signal,
    });
  } catch {
    return false;
  }
}
