import ObjectiveC
import UIKit

/// The app and system around one synthetic call. Its system call activates at once, starts no
/// CallKit call, and lets a test mute from the system's own call screen.
final class HostVoiceApp: VoiceSystemCallPort {
    var state = UIApplication.State.active {
        didSet { Self.provideProtectedData }
    }

    /// The person's grant for the tool model, as the shipping witness reads it.
    var consented = true
    private(set) var systemMute: (() -> Void)?

    func start(owner _: UUID, prepare: @escaping () throws -> Void, activated: @escaping () -> Void,
               ended _: @escaping () -> Void, muted: @escaping () -> Void) throws
    {
        systemMute = muted
        try prepare()
        activated()
    }

    func end(owner _: UUID) {
        systemMute = nil
    }

    /// A host tool has no application object. Shipping code reads only this one property of it.
    private static let provideProtectedData: Void = {
        final class Application: NSObject {
            @objc let isProtectedDataAvailable = true
        }
        let application = Application()
        let shared: @convention(block) (AnyObject) -> AnyObject = { _ in application }
        let method = class_getClassMethod(UIApplication.self, NSSelectorFromString("sharedApplication"))!
        method_setImplementation(method, imp_implementationWithBlock(shared))
    }()
}
