import type { HostComponent, ViewProps } from 'react-native';
import { codegenNativeComponent } from 'react-native';

// Codegen reads this app's native view specs from src/calendar only.
interface NativeProps extends ViewProps {}

export default codegenNativeComponent<NativeProps>(
  'OrotReadingOrder',
) as HostComponent<NativeProps>;
