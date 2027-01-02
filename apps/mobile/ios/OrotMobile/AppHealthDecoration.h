#import <UIKit/UIKit.h>
#import "OrotColdOverviewDrawingSource.h"

// App-owned drawing surface shared by the React manager and native regression tests.
@interface AppHealthDecoration : UIView <OrotColdOverviewDrawingSource>
@property(nonatomic, copy, nullable) NSDictionary *decoration;
@property(nonatomic, strong, nullable) UIColor *inkColor;
@property(nonatomic, strong, nullable) UIColor *trackColor;
@end
