import { PublishingError } from "../../errors.js";
import { signGuardianBatch } from "../signer.js";
import type { PublicationSigner, PublicationWorkflowLogger } from "../types.js";
import type { PublicationWorkflowClient } from "./contracts.js";
import { logWorkflowInfo } from "./logging.js";

// register_app or cancel_release, the manifest writes, then propose_release.
const MAX_GUARDIAN_BATCHES = 3;
const MAX_STALE_BLOCKHASH_RETRIES = 2;
const STALE_BLOCKHASH_PATTERNS = [
  "blockhash not found",
  "block height exceeded",
  "expired blockhash",
];

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isStaleBlockhashError(error: unknown): boolean {
  const message = errorMessage(error).toLowerCase();
  return STALE_BLOCKHASH_PATTERNS.some((pattern) => message.includes(pattern));
}

/** Returns the signer, or throws a `SIGNER_REQUIRED` `PublishingError` when there is none. */
export function requireGuardianSigner(
  signer: PublicationSigner | undefined
): PublicationSigner {
  if (!signer) {
    throw new PublishingError(
      "SIGNER_REQUIRED",
      "Guardian publishing is on, so the release must be proposed onchain before store submission. Provide the keypair of the app's wallet to sign the proposal."
    );
  }
  return signer;
}

async function submitGuardianBatches(
  client: PublicationWorkflowClient,
  signer: PublicationSigner,
  releaseId: string,
  logger?: PublicationWorkflowLogger
) {
  let staleRetries = 0;
  let batch = 1;
  while (batch <= MAX_GUARDIAN_BATCHES + 1) {
    try {
      const { transactions } = await client.prepareGuardianReleaseTransactions({
        releaseId,
        proposerAddress: signer.address,
      });
      if (transactions.length === 0) {
        return;
      }

      logWorkflowInfo(
        logger,
        `Signing and sending Guardian batch ${batch} (${transactions.length} transactions)`,
        { step: "guardian.submit", status: "running", releaseId }
      );
      const signed = await signGuardianBatch(signer, transactions);
      const results = await Promise.allSettled(
        signed.map((signedTransaction) =>
          client.submitGuardianTransaction({ releaseId, signedTransaction })
        )
      );
      const failure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      );
      if (failure) {
        throw failure.reason;
      }
      logWorkflowInfo(logger, `Guardian batch ${batch} landed`, {
        step: "guardian.submit",
        status: "complete",
        releaseId,
        transactionSignatures: results.map(
          (result) =>
            (result as PromiseFulfilledResult<{ transactionSignature: string }>)
              .value.transactionSignature
        ),
      });
      batch += 1;
    } catch (error) {
      if (
        staleRetries < MAX_STALE_BLOCKHASH_RETRIES &&
        isStaleBlockhashError(error)
      ) {
        staleRetries += 1;
        continue;
      }
      throw error;
    }
  }

  throw new Error(
    `The portal kept preparing Guardian transactions after ${MAX_GUARDIAN_BATCHES} batches.`
  );
}

/**
 * Proposes the release to the Guardian program, or finishes a proposal already
 * under way: each batch is prepared from what has landed, checked, signed and
 * sent at once. A stale blockhash prepares the same batch again. Any failure
 * throws a `GUARDIAN_PROPOSAL_FAILED` `PublishingError`; the release stays in
 * the portal and `resume` picks up where the proposal stopped.
 */
export async function proposeGuardianRelease(
  client: PublicationWorkflowClient,
  signer: PublicationSigner,
  releaseId: string,
  logger?: PublicationWorkflowLogger
): Promise<void> {
  logWorkflowInfo(logger, "Proposing release to Guardian", {
    step: "guardian.propose",
    status: "running",
    releaseId,
  });

  try {
    await submitGuardianBatches(client, signer, releaseId, logger);
  } catch (error) {
    throw new PublishingError(
      "GUARDIAN_PROPOSAL_FAILED",
      `Guardian proposal failed: ${errorMessage(
        error
      )}\nThe release ${releaseId} was kept. Fix the cause, then run \`dapp-store resume --release-id ${releaseId} --keypair <path>\`.`,
      { cause: error }
    );
  }

  logWorkflowInfo(logger, "Release proposed to Guardian", {
    step: "guardian.propose",
    status: "complete",
    releaseId,
  });
}
