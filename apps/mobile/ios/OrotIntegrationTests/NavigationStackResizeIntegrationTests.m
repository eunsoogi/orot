#import <UIKit/UIKit.h>
#import <RNScreens/RNSScreenStack.h>
#import <XCTest/XCTest.h>

// The mounting call Fabric makes; its own header needs C++.
@interface RNSScreenStackView (ResizeTesting)
- (void)mountChildComponentView:(UIView *)childComponentView index:(NSInteger)index;
@end

// A keyboard animation resizes the navigation stack through fractional heights.
@interface NavigationStackResizeIntegrationTests : XCTestCase
@end
@implementation NavigationStackResizeIntegrationTests

- (void)resize:(UIView *)stack from:(CGFloat)start to:(CGFloat)end steps:(NSInteger)steps {
    for (NSInteger step = 1; step <= steps; step += 1) {
        CGFloat height = start + (end - start) * step / steps;
        stack.frame = CGRectMake(0, 0, stack.bounds.size.width, height);
        [stack layoutIfNeeded];
    }
}

- (void)testRepeatedKeyboardResizesKeepTheVisibleScreenAsTallAsTheStack {
    UIWindowScene *scene =
        (UIWindowScene *)UIApplication.sharedApplication.connectedScenes.anyObject;
    UIWindow *previousWindow = scene.keyWindow;
    UIWindow *window = [[UIWindow alloc] initWithWindowScene:scene];
    window.rootViewController = [UIViewController new];
    [window makeKeyAndVisible];
    CGFloat full = 874;
    CGFloat shortened = 546;
    RNSScreenStackView *stack =
        [[RNSScreenStackView alloc] initWithFrame:CGRectMake(0, 0, 402, full)];
    UIView *screen =
        [[NSClassFromString(@"RNSScreenView") alloc] initWithFrame:CGRectMake(0, 0, 402, full)];
    [stack mountChildComponentView:screen index:0];
    [window.rootViewController.view addSubview:stack];
    [stack layoutIfNeeded];
    XCTAssertTrue(screen.window == window && [screen isDescendantOfView:stack]);

    // Uneven step counts match dropped frames; without whole-pixel sizes the error grows with each pass.
    for (NSInteger steps = 7; steps <= 23; steps += 1) {
        [self resize:stack from:full to:shortened steps:steps];
        XCTAssertEqualWithAccuracy(screen.bounds.size.height, shortened, 0.01, @"%ld steps",
                                   (long)steps);
        [self resize:stack from:shortened to:full steps:steps];
        XCTAssertEqualWithAccuracy(screen.bounds.size.height, full, 0.01, @"%ld steps",
                                   (long)steps);
    }

    [stack removeFromSuperview];
    window.hidden = YES;
    [previousWindow makeKeyWindow];
}

@end
