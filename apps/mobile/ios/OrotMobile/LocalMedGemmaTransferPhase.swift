import Darwin
import Foundation

/// Value-only phases; only the native binding owns mutations.
enum LocalMedGemmaTransferPhase: Equatable {
    case available, claimed, running(ObjectIdentifier), reading(UUID), handedToImporter(UUID), importPublicationAdmitted(UUID), completed, published, revoked
}

extension LocalMedGemmaSettingsRetirement {
    final class Binding: @unchecked Sendable {
        final class TransferAdmission: @unchecked Sendable {
            fileprivate let binding: Binding
            fileprivate init(binding: Binding) {
                self.binding = binding
            }

            func resume(_ task: URLSessionDataTask) throws {
                try binding.resumeTransfer(task)
            }

            func isCurrent(_ task: URLSessionTask) -> Bool {
                binding.isTransferCurrent(task)
            }

            func end(_ task: URLSessionTask) {
                binding.endTransfer(task)
            }

            func publish(_ task: URLSessionTask, publication: LocalMedGemmaStagedPublication) throws {
                try binding.publishReceivedBytes(task, publication: publication)
            }
        }

        final class ReceivedReadAdmission: @unchecked Sendable {
            private let binding: Binding
            private let id: UUID

            fileprivate init(binding: Binding, id: UUID) {
                self.binding = binding
                self.id = id
            }

            var isCurrent: Bool {
                binding.isReading(id)
            }

            var hasCurrentImportDescriptor: Bool {
                binding.isHandedToImporter(id)
            }

            func claimImportPublication() -> Bool {
                binding.claimImportPublication(id)
            }

            func retire() {
                binding.retireImport(id)
            }

            /// This transfers a read descriptor to an import transaction.
            /// No installed-state or runtime authority is generated.
            func claimReadOnlyDescriptor(_ file: Int32) -> Int32 {
                binding.handoff(file, id: id)
            }
        }

        func claimReceivedRead() -> ReceivedReadAdmission? {
            lock.withLock {
                guard phase == .available else { return nil }
                let id = UUID()
                phase = .reading(id)
                return ReceivedReadAdmission(binding: self, id: id)
            }
        }

        private func isReading(_ id: UUID) -> Bool {
            lock.withLock { phase == .reading(id) }
        }

        private func isHandedToImporter(_ id: UUID) -> Bool {
            lock.withLock { phase == .handedToImporter(id) }
        }

        private func claimImportPublication(_ id: UUID) -> Bool {
            transition(from: .handedToImporter(id), to: .importPublicationAdmitted(id))
        }

        private func retireImport(_ id: UUID) {
            lock.withLock {
                if phase == .reading(id) || phase == .handedToImporter(id) ||
                    phase == .importPublicationAdmitted(id)
                {
                    phase = .revoked
                }
            }
        }

        private func handoff(_ file: Int32, id: UUID) -> Int32 {
            lock.withLock {
                guard phase == .reading(id) else { return -1 }
                let transferred = fcntl(file, F_DUPFD_CLOEXEC, 0)
                if transferred >= 0 {
                    phase = .handedToImporter(id)
                }
                return transferred
            }
        }

        private let lock = NSLock()
        private var phase: LocalMedGemmaTransferPhase = .available

        init(_: BindingAuthority) {}

        var isRetired: Bool {
            lock.withLock { phase == .revoked }
        }

        var mayReportPreflightFailure: Bool {
            lock.withLock { phase == .claimed }
        }

        var hasPublishedReceivedBytes: Bool {
            lock.withLock { phase == .published }
        }

        func claimTransfer() throws -> TransferAdmission {
            try lock.withLock {
                guard phase == .available else { throw LocalMedGemmaTransferError.cancelled }
                phase = .claimed
                return TransferAdmission(binding: self)
            }
        }

        private func resumeTransfer(_ task: URLSessionDataTask) throws {
            try lock.withLock {
                guard phase == .claimed else { throw LocalMedGemmaTransferError.cancelled }
                phase = .running(ObjectIdentifier(task))
                // Foundation resume enqueues delegate delivery. No application
                // callback executes under this lock; start linearizes here.
                task.resume()
            }
        }

        private func isTransferCurrent(_ task: URLSessionTask) -> Bool {
            lock.withLock { phase == .running(ObjectIdentifier(task)) }
        }

        private func endTransfer(_ task: URLSessionTask) {
            _ = transition(from: .running(ObjectIdentifier(task)), to: .completed)
        }

        private func transition(from expected: LocalMedGemmaTransferPhase, to next: LocalMedGemmaTransferPhase) -> Bool {
            lock.withLock {
                guard phase == expected else { return false }
                phase = next
                return true
            }
        }

        /// Commit wins if rename linearizes before cancellation. A complete
        /// file is only staged bytes, never selected or runtime-ready.
        private func publishReceivedBytes(_ task: URLSessionTask, publication: LocalMedGemmaStagedPublication) throws {
            try lock.withLock {
                guard phase == .running(ObjectIdentifier(task)) else { throw LocalMedGemmaTransferError.cancelled }
                try publication.commit()
                phase = .published
            }
        }

        func complete(_: BindingAuthority) {
            lock.withLock {
                if phase != .revoked, phase != .published {
                    phase = .completed
                }
            }
        }

        func revoke(_: BindingAuthority) {
            lock.withLock {
                // A rename that already committed cannot be reported as undone.
                if phase != .published {
                    phase = .revoked
                }
            }
        }
    }
}
