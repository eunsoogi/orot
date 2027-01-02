#import "RecordingSeekRecognizer.h"
#import <UIKit/UIGestureRecognizerSubclass.h>

@implementation RecordingSeekRecognizer {
    __weak UITouch *_pointer;
}

- (void)retire {
    if (!_pointer)
        return;
    _pointer = nil;
    if (self.cancelled)
        self.cancelled();
    self.state = self.state == UIGestureRecognizerStatePossible ? UIGestureRecognizerStateFailed
                                                                : UIGestureRecognizerStateCancelled;
}

- (void)touchesBegan:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    [super touchesBegan:touches withEvent:event];
    if (_pointer) {
        [self retire];
        return;
    }
    if (touches.count != 1) {
        self.state = UIGestureRecognizerStateFailed;
        return;
    }
    UITouch *pointer = touches.anyObject;
    if (!self.started || !self.started([pointer locationInView:self.view])) {
        self.state = UIGestureRecognizerStateFailed;
        return;
    }
    _pointer = pointer;
}

- (void)touchesMoved:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    [super touchesMoved:touches withEvent:event];
    if (!_pointer || ![touches containsObject:_pointer])
        return;
    const auto direction = self.moved([_pointer locationInView:self.view]);
    if (direction == Direction::scroll) {
        [self retire];
    } else if (direction == Direction::scrub) {
        self.state = self.state == UIGestureRecognizerStatePossible
                         ? UIGestureRecognizerStateBegan
                         : UIGestureRecognizerStateChanged;
    }
}

- (void)touchesEnded:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    [super touchesEnded:touches withEvent:event];
    if (!_pointer || ![touches containsObject:_pointer])
        return;
    CGPoint point = [_pointer locationInView:self.view];
    // The final movement can arrive without an earlier move event.
    if (self.moved(point) == Direction::scroll) {
        [self retire];
        return;
    }
    _pointer = nil;
    self.state = UIGestureRecognizerStateEnded;
    self.finished(point);
}

- (void)touchesCancelled:(NSSet<UITouch *> *)touches withEvent:(UIEvent *)event {
    [super touchesCancelled:touches withEvent:event];
    if (_pointer && [touches containsObject:_pointer])
        [self retire];
}

- (void)reset {
    _pointer = nil;
    if (self.cancelled)
        self.cancelled();
    [super reset];
}

@end
