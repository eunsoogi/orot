import CallKit
import Foundation

/// The mute that the system's call screen shows, which follows the app. The app's own changes come
/// back from CallKit as actions too, so they are told apart from a press on the system screen.
struct VoiceSystemCallMute {
    enum Answer { case done, mute, refuse }
    private(set) var isMuted = false
    private var own = Set<UUID>()

    mutating func willRequest(_ action: UUID, muted: Bool) {
        isMuted = muted
        own.insert(action)
    }

    /// The system screen may mute. Lifting a mute needs the app in front, so it is refused here,
    /// and the refused action leaves both sides muted.
    mutating func answer(_ action: UUID, muted: Bool) -> Answer {
        if own.remove(action) != nil || muted == isMuted {
            return .done
        }
        guard muted else { return .refuse }
        isMuted = true
        return .mute
    }
}

extension VoiceSystemCallLifecycle {
    /// Show a change made in the app. A refused request leaves the call itself as the app set it.
    func setMuted(_ muted: Bool, owner: UUID) {
        guard lease.owner == owner, let uuid, mute.isMuted != muted else { return }
        let action = CXSetMutedCallAction(call: uuid, muted: muted)
        mute.willRequest(action.uuid, muted: muted)
        controller.request(CXTransaction(action: action)) { _ in }
    }

    func provider(_ provider: CXProvider, perform action: CXSetMutedCallAction) {
        guard provider === self.provider, action.callUUID == uuid else { action.fail(); return }
        switch mute.answer(action.uuid, muted: action.isMuted) {
        case .done:
            action.fulfill()
        case .refuse:
            action.fail()
        case .mute:
            Self.report(.muted)
            muted?()
            action.fulfill()
        }
    }
}
