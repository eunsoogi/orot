#import <UIKit/UIKit.h>

#include "RecordingSeekContact.h"

using Direction = RecordingSeekContact::Direction;

// UIKit's Possible state is intentional: the raw contact owns the thumb
// before a pan threshold, yet the ancestor scroll view may still take it.
@interface RecordingSeekRecognizer : UIGestureRecognizer
@property(nonatomic, copy) BOOL (^started)(CGPoint);
@property(nonatomic, copy) Direction (^moved)(CGPoint);
@property(nonatomic, copy) void (^finished)(CGPoint);
@property(nonatomic, copy) dispatch_block_t cancelled;
- (void)retire;
@end
