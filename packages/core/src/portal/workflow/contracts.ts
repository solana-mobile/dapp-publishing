import type {
  PublicationCleanupReleaseInput,
  PublicationCleanupReleaseResult,
  PublicationCreateIngestionSessionInput,
  PublicationCreateUploadTargetInput,
  PublicationCreateUploadTargetResult,
  PublicationFinalizeUploadInput,
  PublicationFinalizeUploadResult,
  PublicationGetIngestionSessionInput,
  PublicationGetSessionInput,
  PublicationIngestionSession,
  PublicationPrepareGuardianReleaseInput,
  PublicationPrepareGuardianReleaseResult,
  PublicationSession,
  PublicationSigner,
  PublicationSource,
  PublicationSubmitGuardianTransactionInput,
  PublicationSubmitGuardianTransactionResult,
  PublicationSubmitToStoreInput,
  PublicationSubmitToStoreResult,
  PublicationWorkflowLogger,
} from "../types.js";

/**
 * Portal operations the publication workflow calls, in order: upload the APK,
 * open an ingestion session, poll it until the release is processed, propose
 * the release to Guardian when Guardian publishing is on, then submit the
 * release to the store.
 */
export type PublicationWorkflowClient = {
  // Used for presigned-URL uploads; defaults to global fetch.
  fetch?: typeof fetch;
  createUploadTarget?(
    input: PublicationCreateUploadTargetInput
  ): Promise<PublicationCreateUploadTargetResult>;
  finalizeUpload?(
    input: PublicationFinalizeUploadInput
  ): Promise<PublicationFinalizeUploadResult>;
  createIngestionSession(
    input: PublicationCreateIngestionSessionInput
  ): Promise<PublicationIngestionSession>;
  getIngestionSession(
    input: PublicationGetIngestionSessionInput
  ): Promise<PublicationIngestionSession>;
  getPublicationSession(
    input: PublicationGetSessionInput
  ): Promise<PublicationSession>;
  /** Whether the store requires a Guardian proposal before submission. */
  getGuardianPublishEnabled(): Promise<boolean>;
  /** Returns the next batch of Guardian transactions; empty once proposed. */
  prepareGuardianReleaseTransactions(
    input: PublicationPrepareGuardianReleaseInput
  ): Promise<PublicationPrepareGuardianReleaseResult>;
  /** Relays one signed Guardian transaction to the chain. */
  submitGuardianTransaction(
    input: PublicationSubmitGuardianTransactionInput
  ): Promise<PublicationSubmitGuardianTransactionResult>;
  cleanupRelease?(
    input: PublicationCleanupReleaseInput
  ): Promise<PublicationCleanupReleaseResult>;
  submitToStore(
    input: PublicationSubmitToStoreInput
  ): Promise<PublicationSubmitToStoreResult>;
};

export type PublicationWorkflowOptions = {
  pollIntervalMs?: number;
  maxPollAttempts?: number;
  logger?: PublicationWorkflowLogger;
};

export type PublicationWorkflowInput = {
  dappId?: string;
  source: PublicationSource;
  whatsNew: string;
  idempotencyKey?: string;
  /** The app's wallet. Required when Guardian publishing is on. */
  signer?: PublicationSigner;
};

export type PublicationResumeInput = {
  publicationSessionId?: string;
  releaseId?: string;
  /** The app's wallet. Required when Guardian publishing is on. */
  signer?: PublicationSigner;
};

export type PublicationWorkflowPollOptions = Required<
  Pick<PublicationWorkflowOptions, "pollIntervalMs" | "maxPollAttempts">
>;
