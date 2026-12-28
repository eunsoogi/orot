import CallKit
import Foundation

/// The mute that the system's call screen shows, which follows the app. The app's own changes come
/// back from CallKit as actions too, so they are told apart from a press on the system screen.
final class VoiceSystemCallMute {
    private(set) var isMuted = false
    /// Asks the call to lift its mute after a press. False refuses it at once.
    var release: (() -> Bool)?
    private var own = Set<UUID>()
    /// Presses that lift the mute, answered when the call is really heard again or stays muted.
    private var waiting: [(Bool) -> Void] = []

    /// A change made in the app. Returns the action to request, or nil when the screen already
    /// shows it or a waiting press brings it there.
    func change(to muted: Bool, action: UUID = UUID()) -> UUID? {
        let released = !muted && !waiting.isEmpty
        let changes = muted != isMuted && !released
        isMuted = muted
        settle(released)
        guard changes else { return nil }
        own.insert(action)
        return action
    }

    /// One action of the system. Both sides stay as they were until it is answered with true.
    func perform(_ action: UUID, muted: Bool, mute: () -> Void, answer: @escaping (Bool) -> Void) {
        if own.remove(action) != nil || (!muted && !isMuted) {
            answer(true)
        } else if muted {
            // Also a mute that is being lifted: the last press decides.
            isMuted = true
            settle(false)
            mute()
            answer(true)
        } else {
            waiting.append(answer)
            if release?() != true {
                settle(false)
            }
        }
    }

    /// The call is over, so nothing can be lifted any more.
    func end() {
        release = nil
        settle(false)
    }

    private func settle(_ done: Bool) {
        let answers = waiting
        waiting = []
        answers.forEach { $0(done) }
    }
}

extension VoiceSystemCallPort {
    /// The local voice conversation has no mute to show or to lift.
    func setMuted(_: Bool, owner _: UUID) {}
    func onRelease(owner _: UUID, _: @escaping () -> Bool) {}
}

extension VoiceSystemCallLifecycle {
    func onRelease(owner: UUID, _ release: @escaping () -> Bool) {
        guard lease.owner == owner else { return }
        mute.release = release
    }

    /// Show a change made in the app. A refused request leaves the call itself as the app set it.
    func setMuted(_ muted: Bool, owner: UUID) {
        guard lease.owner == owner, let uuid else { return }
        let action = CXSetMutedCallAction(call: uuid, muted: muted)
        guard mute.change(to: muted, action: action.uuid) != nil else { return }
        controller.request(CXTransaction(action: action)) { _ in }
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        guard provider === self.provider, action.callUUID == uuid else { action.fail(); return }
        mute.perform(action.uuid, muted: action.isMuted, mute: {
            Self.report(.muted)
            muted?()
        }, answer: { $0 ? action.fulfill() : action.fail() })
    }
}
