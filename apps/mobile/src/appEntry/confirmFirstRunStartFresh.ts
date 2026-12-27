import { t } from '../i18n';
import { presentConfirmation } from '../ui/confirmDialog';

/** The native alert cannot change while open. Check the latest backup
 * before accepting, and ask again if the earlier alert missed the warning. */
export function confirmFirstRunStartFresh({
  proceed,
  needsReinstallWarning,
  unreachable,
}: {
  proceed: () => void;
  needsReinstallWarning: () => boolean;
  unreachable: boolean;
}) {
  const warned = needsReinstallWarning();
  const note = warned
    ? t('restore.startFresh.newerSchemaNote')
    : unreachable
      ? t('restore.startFresh.unreachableNote')
      : undefined;
  const body = t('restore.startFresh.body');
  presentConfirmation(
    t('restore.startFresh.title'),
    note ? `${note} ${body}` : body,
    [
      { text: t('restore.startFresh.cancel'), style: 'cancel' },
      {
        text: t('restore.startFresh.confirm'),
        onPress: () => {
          if (!warned && needsReinstallWarning()) {
            confirmFirstRunStartFresh({
              proceed,
              needsReinstallWarning,
              unreachable,
            });
            return;
          }
          proceed();
        },
      },
    ],
  );
}
