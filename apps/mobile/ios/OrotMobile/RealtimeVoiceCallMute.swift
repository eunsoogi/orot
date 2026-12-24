import Foundation

/// Mute closes the person's microphone and nothing else, as on a phone call. The system call, its
/// audio session and the assistant's speech stay, so a muted call goes on in the background under
/// the same proof of ownership as one that is not muted. No sound is played to keep the app alive.
extension RealtimeVoiceCall {
    func pause(_ identifier: String) throws {
        guard id == identifier else { return }
        // A call that is still opening has no confirmed microphone to mute, so close it.
        guard liveIsCurrent(), ready else { try stop(identifier); return }
        guard !paused || opening != nil else { return }
        // First of all, no later frame passes and no waiting one leaves.
        inputBudget.setMuted(true)
        audio.setInputMuted(true)
        socket.discardInput()
        // Settle the open request before the mute shows: only a call that is not muted still owns it.
        // Without its tools the call also loses the proof that it may go on in the background.
        if managedResponses?.suspendForMute() != true {
            retireManagedResponses()
        }
        guard id == identifier, liveIsCurrent() else { return }
        paused = true; liveUnmuteID = nil
        timer?.invalidate(); timer = nil
        let callback = opening; opening = nil
        callback?(.failure(Failure.stopped))
        socket.send(["type": "session.input_audio.mute"])
        if let systemCallOwner {
            systemCall?.setMuted(true, owner: systemCallOwner)
        }
        state("stopped")
    }

    /// Lift the mute. The microphone opens only when the service confirms this exact command.
    /// This is the one way out of a mute, and it needs the app in front.
    func resume(_ identifier: String, completion: @escaping (Result<Void, Error>) -> Void) {
        guard id == identifier, paused, opening == nil, token != nil, foreground(), liveIsCurrent() else {
            completion(.failure(Failure.unavailable)); return
        }
        opening = completion
        let command = UUID().uuidString
        liveUnmuteID = command
        permission { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self, self.id == identifier, self.liveUnmuteID == command else { return }
                guard allowed, self.foreground() else { self.fail(); return }
                self.socket.send(["type": "session.input_audio.unmute", "event_id": command])
            }
        }
        timer = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            guard let self, id == identifier, liveUnmuteID == command else { return }
            fail()
        }
    }

    func receiveUnmuted(_ event: [String: Any]) {
        // A receipt that arrives while the app is away opens no microphone; the time limit stays.
        guard paused, let command = liveUnmuteID, event["client_event_id"] as? String == command,
              liveIsCurrent(), foreground() else { return }
        liveUnmuteID = nil
        timer?.invalidate(); timer = nil
        paused = false
        inputBudget.setMuted(false)
        audio.setInputMuted(false)
        if let systemCallOwner {
            systemCall?.setMuted(false, owner: systemCallOwner)
        }
        managedResponses?.resumeAfterMute()
        let callback = opening; opening = nil
        callback?(.success(()))
        if id != nil, !paused {
            state(audio.isDrained ? "listening" : "speaking")
        }
    }

    /// Whether a muted call may stay. Inactive is not left; the background needs the same proof as
    /// a call that is not muted. This never lets a tool run or a result start to leave.
    func keepsMutedConnection() -> Bool {
        paused && liveIsCurrent() && (!background() || canContinueAcknowledgedManagedCall())
    }

    func mayKeepConnection() -> Bool {
        managedExecutionAllowed() || keepsMutedConnection()
    }

    /// Results need a call that is not muted. The one exception is the rest of a result that had begun
    /// to leave when the call was muted; stopping there would make its delivery unknown.
    func mayWriteManagedResult() -> Bool {
        if ready, !paused, token != nil, managedExecutionAllowed() {
            return true
        }
        return managedResponses?.finishesMutedWrite == true && (foreground() || keepsMutedConnection())
    }
}

/// Decides on the audio thread which microphone bytes may wait for the main queue. Bounded, so no
/// callback backlog grows, and shut during a mute, so no frame of it can leave later.
final class RealtimeInputBudget {
    enum Result { case accepted, closed, overflow }
    private let lock = NSLock()
    private var bytes = 0
    private var closed = false
    private var muted = false

    func setMuted(_ value: Bool) {
        lock.lock(); muted = value; lock.unlock()
    }

    func reserve(_ count: Int) -> Result {
        lock.lock(); defer { lock.unlock() }
        guard !closed, !muted else { return .closed }
        guard bytes + count <= 96000 else { closed = true; return .overflow }
        bytes += count; return .accepted
    }

    func release(_ count: Int) {
        lock.lock(); bytes -= count; lock.unlock()
    }
}
