/**
 * Why a publishing call failed:
 * - `INVALID_PORTAL_URL`: the portal URL is malformed or not HTTPS.
 * - `INVALID_KEYPAIR`: the keypair file is missing or not a Solana keypair.
 * - `SIGNER_REQUIRED`: Guardian publishing is on and no signer was given.
 * - `GUARDIAN_PROPOSAL_FAILED`: proposing the release to Guardian failed; the
 *   release is kept and can be resumed.
 */
export type PublishingErrorCode =
  | "INVALID_PORTAL_URL"
  | "INVALID_KEYPAIR"
  | "SIGNER_REQUIRED"
  | "GUARDIAN_PROPOSAL_FAILED";

export class PublishingError extends Error {
  readonly code: PublishingErrorCode;

  constructor(
    code: PublishingErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message);
    this.name = "PublishingError";
    this.code = code;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}
