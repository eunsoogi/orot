import { Alert } from 'react-native';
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
export function askDailyLink(
  name: DailyLinkName,
  signal: AbortSignal,
): Promise<boolean> {
  return new Promise(resolve => {
    if (signal.aborted) return resolve(false);
    const finish = (ok: boolean) => {
      signal.removeEventListener('abort', deny);
      resolve(ok && !signal.aborted);
    };
    const deny = () => finish(false);
    signal.addEventListener('abort', deny, { once: true });
    Alert.alert(
      t('dailyReport.link.title'),
      t('dailyReport.link.detail', { source: t(labels[name]) }),
      [
        { text: t('dailyReport.link.deny'), style: 'cancel', onPress: deny },
        { text: t('dailyReport.link.allow'), onPress: () => finish(true) },
      ],
      { cancelable: true, onDismiss: deny },
    );
  });
}
