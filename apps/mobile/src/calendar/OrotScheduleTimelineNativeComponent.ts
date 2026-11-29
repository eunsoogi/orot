import type { CodegenTypes, HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

type Viewport = Readonly<{
  sessionRevision: CodegenTypes.Int32;
  week: CodegenTypes.Int32;
  density: CodegenTypes.Double;
}>;
type Source = Readonly<{
  sessionRevision: CodegenTypes.Int32;
  sourceOwner: string;
}>;
type Interaction = Readonly<{ sessionRevision: CodegenTypes.Int32 }>;
type Day = Readonly<{ revision: CodegenTypes.Int32; date: string }>;
type Event = Readonly<{
  revision: CodegenTypes.Int32;
  date: string;
  token: string;
}>;

interface NativeProps extends ViewProps {
  readonly presentation: string;
  readonly active: boolean;
  readonly sessionRevision: CodegenTypes.Int32;
  readonly initialWeek: CodegenTypes.Int32;
  readonly headerInset: CodegenTypes.Double;
  readonly bottomInset: CodegenTypes.Double;
  readonly trailingGutter: CodegenTypes.Double;
  readonly onViewportSettled?: CodegenTypes.DirectEventHandler<Viewport>;
  readonly onSourceReady?: CodegenTypes.DirectEventHandler<Source>;
  readonly onInteractionStarted?: CodegenTypes.DirectEventHandler<Interaction>;
  readonly onDayPress?: CodegenTypes.DirectEventHandler<Day>;
  readonly onEventPress?: CodegenTypes.DirectEventHandler<Event>;
  readonly onOverflowPress?: CodegenTypes.DirectEventHandler<Day>;
}

export default codegenNativeComponent<NativeProps>(
  'OrotScheduleTimeline',
) as HostComponent<NativeProps>;
