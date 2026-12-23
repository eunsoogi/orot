import type { ReactNode } from 'react';

export type DietEditorSheetProps = {
  readonly title?: string;
  readonly glassBack?: boolean;
  readonly onCancel: () => void;
  readonly cancelTestID: string;
  readonly cancelDisabled?: boolean;
  readonly hideHeader?: boolean;
  readonly maxWidth?: number;
  readonly testID?: string;
  readonly trailingAction?: ReactNode;
  readonly glassClose?: boolean;
  readonly preservingRail?: boolean;
  readonly edgeScrollIndicators?: boolean;
  readonly editRail?: 'portion' | 'snapshot' | 'custom';
  readonly compactModalCommit?: boolean;
  readonly activeCommitId?: string;
  readonly children: ReactNode;
};
