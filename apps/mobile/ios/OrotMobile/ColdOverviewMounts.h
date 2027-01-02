#import <UIKit/UIKit.h>

// The one startup window owns this token. Only a mounted Fabric marker in that window
// can signal pending updates; releasing the token ends delivery without touching React.
FOUNDATION_EXPORT NSObject *_Nullable OrotObserveColdOverviewMounts(
    UIWindow *_Nonnull window, dispatch_block_t _Nonnull mounted);
