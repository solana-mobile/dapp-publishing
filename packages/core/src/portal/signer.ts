import {
  GUARDIAN_PROGRAM_ADDRESS,
  GuardianInstruction,
  parseGuardianInstruction,
} from "@solana-mobile/guardian-client";
import {
  assertIsInstructionWithData,
  assertIsTransactionWithinSizeLimit,
  decompileTransactionMessage,
  getBase64EncodedWireTransaction,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
  getTransactionLifetimeConstraintFromCompiledTransactionMessage,
  type CompiledTransactionMessageWithLifetime,
  type LegacyCompiledTransactionMessage,
  type Transaction,
} from "@solana/kit";

import type { PublicationSigner } from "./types.js";

type CompiledMessage = LegacyCompiledTransactionMessage &
  CompiledTransactionMessageWithLifetime;

type DecodedTransaction = {
  transaction: Transaction;
  message: CompiledMessage;
};

function decodeLegacyTransaction(serialized: string): DecodedTransaction {
  const transaction = getTransactionDecoder().decode(
    Buffer.from(serialized, "base64")
  );
  const message = getCompiledTransactionMessageDecoder().decode(
    transaction.messageBytes
  );
  // Address lookup tables would hide accounts from the checks below.
  if (message.version !== "legacy") {
    throw new Error(
      `Portal transaction must use the legacy format; received version ${message.version}.`
    );
  }

  return { transaction, message: message as CompiledMessage };
}

function assertGuardianBatch(batch: DecodedTransaction[], wallet: string) {
  const apps = new Set<string>();
  const expectWallet = (account: string, role: string) => {
    if (account !== wallet) {
      throw new Error(
        `A Guardian transaction names ${account}, not the keypair ${wallet}, as ${role}.`
      );
    }
  };

  for (const { message } of batch) {
    const decompiled = decompileTransactionMessage(message);
    if (decompiled.feePayer.address !== wallet) {
      throw new Error(
        `A Guardian transaction is paid by ${decompiled.feePayer.address}, not the keypair ${wallet}.`
      );
    }
    if (decompiled.instructions.length === 0) {
      throw new Error("A Guardian transaction holds no instruction.");
    }

    for (const instruction of decompiled.instructions) {
      if (instruction.programAddress !== GUARDIAN_PROGRAM_ADDRESS) {
        throw new Error(
          `A Guardian transaction calls an unexpected program, ${instruction.programAddress}.`
        );
      }
      assertIsInstructionWithData(instruction);
      const parsed = parseGuardianInstruction(instruction);
      switch (parsed.instructionType) {
        case GuardianInstruction.RegisterApp:
          expectWallet(parsed.accounts.funder.address, "funder");
          expectWallet(parsed.data.authority, "authority");
          break;
        case GuardianInstruction.WriteReleaseManifest:
        case GuardianInstruction.ProposeRelease:
          expectWallet(parsed.accounts.funder.address, "funder");
          expectWallet(parsed.accounts.authority.address, "authority");
          break;
        case GuardianInstruction.CancelRelease:
          expectWallet(parsed.accounts.authority.address, "authority");
          break;
        default:
          throw new Error(
            `A Guardian transaction holds a ${
              GuardianInstruction[parsed.instructionType]
            } instruction, which the portal never sends.`
          );
      }
      apps.add(parsed.accounts.app.address);
    }
  }

  if (apps.size > 1) {
    throw new Error("The Guardian transactions name more than one app.");
  }
}

/**
 * Signs a batch of portal-prepared Guardian transactions (base64 serialized,
 * unsigned, legacy) and returns them base64 serialized with the signer's
 * signature. Throws without signing anything unless every transaction is paid
 * by the signer and holds only RegisterApp, WriteReleaseManifest,
 * ProposeRelease or CancelRelease instructions for a single app, with the
 * signer as funder and authority.
 */
export async function signGuardianBatch(
  signer: PublicationSigner,
  serializedTransactions: string[]
): Promise<string[]> {
  const batch = serializedTransactions.map(decodeLegacyTransaction);
  assertGuardianBatch(batch, signer.address);

  const signable = await Promise.all(
    batch.map(async ({ transaction, message }) => {
      const signableTransaction = {
        ...transaction,
        lifetimeConstraint:
          await getTransactionLifetimeConstraintFromCompiledTransactionMessage(
            message
          ),
      };
      assertIsTransactionWithinSizeLimit(signableTransaction);
      return signableTransaction;
    })
  );
  const signatures = await signer.signTransactions(signable);

  return batch.map(({ transaction }, index) =>
    getBase64EncodedWireTransaction({
      ...transaction,
      signatures: { ...transaction.signatures, ...signatures[index] },
    })
  );
}
