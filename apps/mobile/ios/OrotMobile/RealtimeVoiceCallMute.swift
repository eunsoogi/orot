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
        deferredAppRelease = nil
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
        paused = true; liveUnmuteID = nil; releasedOnSystemScreen = false
        timer?.invalidate(); timer = nil
        let callback = opening; opening = nil
        callback?(.failure(Failure.stopped))
        socket.send(["type": "session.input_audio.mute"])
        if let systemCallOwner {
            systemCall?.setMuted(true, owner: systemCallOwner)
        }
        state("stopped")
    }

    /// Publish native's return to muted state before rejecting a cancelled release.
    func returnToMute(_ identifier: String) {
        guard id == identifier, !paused || opening != nil else { return }
        emit("VoiceRealtimePaused", ["callId": identifier])
        do { try pause(identifier) } catch { fail() }
    }

    /// Lift the mute in the app, which needs the app in front.
    func resume(_ identifier: String, completion: @escaping (Result<Void, Error>) -> Void) {
        guard id == identifier, token != nil, foreground(), liveIsCurrent() else {
            completion(.failure(Failure.unavailable)); return
        }
        // The system screen was faster: join that release, or find it done.
        if ready, !paused {
            completion(.success(())); return
        }
        if releasedOnSystemScreen, let earlier = opening {
            opening = { earlier($0); completion($0) }
            return
        }
        guard paused, opening == nil else { completion(.failure(Failure.unavailable)); return }
        requestRelease(identifier, completion: completion)
    }

    /// The person's own press on the system call screen, the one way to lift a mute outside the app.
    /// Everything it needs stayed open during the mute, so nothing is started here.
    func releaseFromSystemScreen() -> Bool {
        guard let id, paused, liveIsCurrent(), holdsOpenAudio() else { return false }
        guard !releasedOnSystemScreen else { return true }
        releasedOnSystemScreen = true
        // The press also carries a release that the app had begun before it was left.
        requestRelease(id, completion: opening ?? { _ in })
        return true
    }

    private func ownsOpenAudio() -> Bool {
        guard ready, let token else { return false }
        return ownership.isActive(token) && audio.isRunning
    }

    private func holdsOpenAudio() -> Bool {
        systemCallActive && systemCallOwner != nil && ownsOpenAudio()
    }

    private func mayRelease() -> Bool {
        releasedOnSystemScreen ? holdsOpenAudio() : foreground()
    }

    /// The microphone opens only when the service confirms this exact command.
    private func requestRelease(_ identifier: String, completion: @escaping (Result<Void, Error>) -> Void) {
        opening = completion
        let command = UUID().uuidString
        deferredAppRelease = nil
        liveUnmuteID = command
        permission { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self, self.id == identifier, self.liveUnmuteID == command else { return }
                guard allowed else { self.fail(); return }
                guard self.mayRelease() else { self.withdrawRelease(identifier); return }
                self.socket.send(["type": "session.input_audio.unmute", "event_id": command])
            }
        }
        timer?.invalidate()
        timer = Timer.scheduledTimer(withTimeInterval: 20, repeats: false) { [weak self] _ in
            guard let self, id == identifier, liveUnmuteID == command else { return }
            fail()
        }
    }

    /// A press on the system screen whose call lost its open audio since leaves the call muted.
    private func withdrawRelease(_ identifier: String) {
        guard releasedOnSystemScreen else { fail(); return }
        do { try pause(identifier) } catch { fail() }
    }

    func receiveUnmuted(_ event: [String: Any]) {
        guard paused, let id, let command = liveUnmuteID, event["client_event_id"] as? String == command,
              liveIsCurrent() else { return }
        if deferredAppRelease?.command == command {
            // A repeated receipt cannot overtake the active return's permission proof.
            if background() {
                retireDeferredAppReleaseOnBackground()
            } else {
                resumeDeferredAppRelease()
            }
            return
        }
        guard mayRelease() else {
            if releasedOnSystemScreen {
                withdrawRelease(id)
            } else if opening != nil, ownsOpenAudio() {
                if background() {
                    // This admitted background call stays muted; the service has already confirmed.
                    retireConfirmedAppReleaseInBackground(id)
                } else {
                    // The service has confirmed this exact release. Only local admission waits now.
                    deferredAppRelease = AppReleaseReceipt(command: command)
                    timer?.invalidate(); timer = nil
                }
            }
            return
        }
        completeRelease(id)
    }

    /// An app release acknowledged while briefly inactive can open only the same live input on return.
    func resumeDeferredAppRelease() {
        guard foreground(), let receipt = deferredAppRelease, !receipt.checkingPermission else { return }
        guard let id, deferredReleaseCurrent(receipt.command) else { fail(); return }
        deferredAppRelease?.checkingPermission = true
        permission { [weak self] allowed in
            DispatchQueue.main.async {
                guard let self, self.id == id, self.deferredAppRelease?.command == receipt.command else { return }
                guard allowed, self.deferredReleaseCurrent(receipt.command) else { self.fail(); return }
                guard self.foreground() else {
                    self.deferredAppRelease?.checkingPermission = false
                    self.retireDeferredAppReleaseOnBackground()
                    return
                }
                self.completeRelease(id)
            }
        }
    }

    private func deferredReleaseCurrent(_ command: String) -> Bool {
        paused && !releasedOnSystemScreen && opening != nil && liveUnmuteID == command
            && liveIsCurrent() && ownsOpenAudio()
    }

    /// Use the same admission decision for both lifecycle notification and exact background receipt.
    func backgroundContinuationStage() -> VoiceSystemCallLifecycle.DiagnosticStage {
        VoiceSystemCallLifecycle.backgroundStage(systemCallActive: systemCallActive,
                                                 managed: managedResponsesTransport && !canContinueAcknowledgedManagedCall(), audioStarting: audioStarting)
    }

    /// Genuine background is not a brief inactive return. Keep the admitted muted connection
    /// under the existing background policy and cancel the app's release, not its call.
    func retireDeferredAppReleaseOnBackground() {
        guard background(), let receipt = deferredAppRelease, let id else { return }
        guard deferredReleaseCurrent(receipt.command) else { fail(); return }
        retireConfirmedAppReleaseInBackground(id)
    }

    private func retireConfirmedAppReleaseInBackground(_ id: String) {
        guard backgroundContinuationStage() == .backgroundContinued, ownsOpenAudio() else { fail(); return }
        returnToMute(id)
    }

    private func completeRelease(_ id: String) {
        deferredAppRelease = nil
        liveUnmuteID = nil
        timer?.invalidate(); timer = nil
        paused = false
        inputBudget.setMuted(false)
        audio.setInputMuted(false)
        if let systemCallOwner {
            systemCall?.setMuted(false, owner: systemCallOwner)
        }
        if releasedOnSystemScreen {
            releasedOnSystemScreen = false
            emit("VoiceRealtimeResumed", ["callId": id])
        }
        managedResponses?.resumeAfterMute()
        let callback = opening; opening = nil
        callback?(.success(()))
        if self.id != nil, !paused {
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
