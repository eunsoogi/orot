#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN
/// Keeps UIKit's History action presentation and its explicit full-swipe policy together.
NS_INLINE UISwipeActionsConfiguration *
SharedTrailingSwipeConfiguration(NSArray<UIContextualAction *> *actions, BOOL fullSwipe) {
    UISwipeActionsConfiguration *configuration =
        [UISwipeActionsConfiguration configurationWithActions:actions];
    configuration.performsFirstActionWithFullSwipe = fullSwipe;
    return configuration;
}
NS_ASSUME_NONNULL_END
