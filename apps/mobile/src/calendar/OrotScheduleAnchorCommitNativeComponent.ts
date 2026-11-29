import type { CodegenTypes, HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

type CommittedAnchor = Readonly<{
  generation: CodegenTypes.Int32;
  y: CodegenTypes.Double;
}>;

interface NativeProps extends ViewProps {
  readonly generation: CodegenTypes.Int32;
  readonly rowTop: CodegenTypes.Double;
  readonly rowHeight: CodegenTypes.Double;
  readonly targetY: CodegenTypes.Double;
  readonly onCommittedAnchor?: CodegenTypes.DirectEventHandler<CommittedAnchor>;
}

export default codegenNativeComponent<NativeProps>(
  'OrotScheduleAnchorCommit',
) as HostComponent<NativeProps>;
