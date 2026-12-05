import { AppText } from '../../layout/AppText';
import { overviewArtifactStyles as styles } from './overviewArtifactStyles';

/** Lines below a saved result naming current imported documents it does not
 * reflect, with the reason. Shown only with a saved result. */
export function OverviewDocumentNotices({
  notices,
  testID,
}: {
  readonly notices?: readonly string[];
  readonly testID: string;
}) {
  return notices?.map((notice, index) => (
    <AppText key={notice} style={styles.caption} testID={`${testID}-${index}`}>
      {notice}
    </AppText>
  ));
}
