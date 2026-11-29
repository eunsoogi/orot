#import <React/RCTViewComponentView.h>
#import <react/renderer/components/OrotScheduleAnchorCommitSpec/ComponentDescriptors.h>
// The app Swift umbrella includes unrelated React and OS declarations.
// Keep the two exported members of this Swift UIView's interface local here.
@interface OrotScheduleTimelineView : UIView
@property(nonatomic, copy, nullable) void (^eventSink)
    (NSString *_Nonnull action, NSDictionary *_Nonnull payload);
- (void)applyPresentation:(NSString *_Nonnull)presentation
                   active:(BOOL)active
          sessionRevision:(int32_t)sessionRevision
              initialWeek:(int32_t)initialWeek
              headerInset:(double)headerInset
              bottomInset:(double)bottomInset
           trailingGutter:(double)trailingGutter;
@end

using namespace facebook::react;

/// Fabric owns the host lifecycle only. Swift owns all held gesture frames.
@interface OrotScheduleTimelineComponent : RCTViewComponentView
@end

@implementation OrotScheduleTimelineComponent {
    OrotScheduleTimelineView *_timeline;
}

+ (ComponentDescriptorProvider)componentDescriptorProvider {
    return concreteComponentDescriptorProvider<OrotScheduleTimelineComponentDescriptor>();
}

- (instancetype)initWithFrame:(CGRect)frame {
    if (self = [super initWithFrame:frame]) {
        _timeline = [[OrotScheduleTimelineView alloc] initWithFrame:self.bounds];
        self.contentView = _timeline;
        __weak OrotScheduleTimelineComponent *weakSelf = self;
        _timeline.eventSink = ^(NSString *_Nonnull action, NSDictionary *_Nonnull payload) {
          [weakSelf publishAction:action payload:payload];
        };
    }
    return self;
}

- (void)updateProps:(const Props::Shared &)props oldProps:(const Props::Shared &)oldProps {
    [super updateProps:props oldProps:oldProps];
    const auto &current = static_cast<const OrotScheduleTimelineProps &>(*props);
    NSString *presentation = [[NSString alloc] initWithBytes:current.presentation.data()
                                                      length:current.presentation.size()
                                                    encoding:NSUTF8StringEncoding];
    [_timeline applyPresentation:presentation ?: @""
                          active:current.active
                 sessionRevision:current.sessionRevision
                     initialWeek:current.initialWeek
                     headerInset:current.headerInset
                     bottomInset:current.bottomInset
                  trailingGutter:current.trailingGutter];
}

- (void)publishAction:(NSString *)action payload:(NSDictionary *)payload {
    if (!_eventEmitter) {
        return;
    }
    auto emitter = std::static_pointer_cast<const OrotScheduleTimelineEventEmitter>(_eventEmitter);
    auto revision = [payload[@"revision"] intValue];
    auto sessionRevision = [payload[@"sessionRevision"] intValue];
    std::string date = [payload[@"date"] UTF8String] ?: "";
    if ([action isEqualToString:@"source"]) {
        std::string sourceOwner = [payload[@"sourceOwner"] UTF8String] ?: "";
        emitter->onSourceReady({sessionRevision, sourceOwner});
    } else if ([action isEqualToString:@"interaction"]) {
        emitter->onInteractionStarted({sessionRevision});
    } else if ([action isEqualToString:@"viewport"]) {
        emitter->onViewportSettled(
            {sessionRevision, [payload[@"week"] intValue], [payload[@"density"] doubleValue]});
    } else if ([action isEqualToString:@"event"]) {
        std::string token = [payload[@"token"] UTF8String] ?: "";
        emitter->onEventPress({revision, date, token});
    } else if ([action isEqualToString:@"day"]) {
        emitter->onDayPress({revision, date});
    } else if ([action isEqualToString:@"overflow"]) {
        emitter->onOverflowPress({revision, date});
    }
}

+ (BOOL)shouldBeRecycled {
    return NO;
}
@end
