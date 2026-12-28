import type { NavigationRouteOwnership } from '../navigation/navigationRouteContracts';
import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { appTypography } from '../layout/appTypography';
import { reportReadingLayout } from '../layout/reportReadingLayout';
import { AppText as Text } from '../layout/AppText';
import { useRetryUnsettledMemoryRead } from './useRetryUnsettledMemoryRead';
import { t } from '../i18n';
import { openSavedGeneratedReportReferences } from './openSavedGeneratedReportReferences';

/** Load the protected original only after selecting its identity-only pin. */
export function SavedConversationAnswerDetail({
  artifactId,
  isReadCurrent,
  canDisplay = isReadCurrent,
  blocked = false,
  readOwnership,
}: {
  readonly artifactId: string;
  readonly isReadCurrent: () => boolean;
  readonly canDisplay?: () => boolean;
  readonly blocked?: boolean;
  readonly readOwnership?: NavigationRouteOwnership;
}) {
  const [value, setValue] = useState<{
    artifactId: string;
    answer: string | null;
    failed?: true;
  }>();
  const settled = useRef(false);
  const { attempt, read } = useRetryUnsettledMemoryRead(
    blocked,
    settled,
    isReadCurrent,
    readOwnership,
  );
  useEffect(
    () =>
      read(
        async current => {
          const storage = await openSavedGeneratedReportReferences(current);
          const owns = () =>
            current() && storage.isCurrentDatabase?.() !== false;
          const answer = await storage.readSavedConversationAnswer(
            artifactId,
            owns,
          );
          // Without its database an empty result says nothing about the answer.
          if (!owns()) throw new Error('The saved answer could not be read.');
          return answer;
        },
        answer => setValue({ artifactId, answer }),
        () => setValue({ artifactId, answer: null, failed: true }),
      ),
    [artifactId, attempt, read],
  );
  if (!canDisplay()) return null;
  if (value?.artifactId !== artifactId)
    return <Text>{t('savedMemory.loading')}</Text>;
  return (
    <View style={reportReadingLayout.sections}>
      <Text accessibilityRole="header" style={appTypography.title3}>
        {t('historyDisplay.answerMemoryTitle')}
      </Text>
      <Text
        selectable
        accessibilityRole={value.failed && 'alert'}
        style={appTypography.body}
      >
        {value.answer ??
          t(value.failed ? 'savedMemory.failed' : 'savedMemory.notFound')}
      </Text>
    </View>
  );
}
