import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { beforeAll, describe, expect, it, jest } from "@jest/globals";
import {
  getCancelReleaseInstruction,
  getProposeReleaseInstruction,
  getSetAppDeveloperInstruction,
} from "@solana-mobile/guardian-client";
import {
  appendTransactionMessageInstructions,
  compileTransaction,
  createKeyPairSignerFromPrivateKeyBytes,
  createNoopSigner,
  createTransactionMessage,
  getBase64EncodedWireTransaction,
  getPublicKeyFromAddress,
  getTransactionDecoder,
  pipe,
  setTransactionMessageFeePayer,
  setTransactionMessageLifetimeUsingBlockhash,
  verifySignature,
  type Address,
  type Blockhash,
  type Instruction,
  type KeyPairSigner,
} from "@solana/kit";

import { PublishingError } from "../../errors.js";
import {
  createPortalClient,
  publishRelease,
  resumeRelease,
} from "../publishRelease.js";

type RecordedRequest = { url: string; method: string; body: string };

function trpcResponse(data: unknown) {
  return new Response(JSON.stringify({ result: { data } }), { status: 200 });
}

function createRecordingPortal(responses: Record<string, unknown>) {
  const requests: RecordedRequest[] = [];
  const fetchMock = async (url: unknown, init?: RequestInit) => {
    const href = String(url);
    requests.push({
      url: href,
      method: init?.method ?? "GET",
      body: typeof init?.body === "string" ? init.body : "",
    });

    const procedure = href.match(/\/trpc\/([^?]+)/)?.[1];
    if (!procedure) {
      for await (const _chunk of init?.body as AsyncIterable<unknown>) {
        // Drain the streamed APK upload.
      }
      return new Response(null, { status: 200 });
    }
    if (!(procedure in responses)) {
      throw new Error(`Unexpected portal procedure: ${procedure}`);
    }
    const response = responses[procedure];
    if (typeof response !== "function") {
      return trpcResponse(response);
    }
    const next = response();
    return next instanceof Response ? next : trpcResponse(next);
  };

  const procedures = () =>
    requests
      .map(({ url }) => url.match(/\/trpc\/([^?]+)/)?.[1])
      .filter((procedure): procedure is string => Boolean(procedure));

  return { fetch: fetchMock as typeof fetch, requests, procedures };
}

const portalResponses = {
  "publication.getGuardianPublishEnabled": false,
  "publication.createUploadTarget": {
    uploadUrl: "https://uploads.example.com/staging/app.apk",
    key: "releases/app.apk",
    providerId: "r2",
    publicUrl: "https://cdn.example.com/releases/app.apk",
    stagingKey: "staging/app.apk",
  },
  "publication.finalizeUpload": {
    key: "releases/app.apk",
    providerId: "r2",
    publicUrl: "https://cdn.example.com/releases/app.apk",
    reused: false,
  },
  "publication.createIngestionSession": {
    id: "ingestion-1",
    status: "Processing",
  },
  "publication.getIngestionSession": {
    id: "ingestion-1",
    status: "Ready",
    releaseId: "release-1",
    publicationSessionId: "session-1",
    androidPackage: "com.example.app",
    versionName: "1.2.3",
  },
  "publication.getPublicationSession": {
    id: "session-1",
    releaseId: "release-1",
    ingestionSessionId: "ingestion-1",
    stage: "PreparedForMint",
  },
  "publication.submitToStore": {
    success: true,
    hubspotTicketId: "ticket-1",
    message: "Submitted",
  },
};

describe("createPortalClient", () => {
  it("derives the API URL from portalUrl and uses the injected fetch", async () => {
    const fetchMock = jest.fn(async (_url: unknown, _init?: unknown) =>
      trpcResponse({ id: "session-1", releaseId: "release-1" })
    );
    const client = createPortalClient({
      apiKey: "secret",
      portalUrl: "https://portal.example.com",
      fetch: fetchMock as unknown as typeof fetch,
    });

    await client.getPublicationSession({ publicationSessionId: "session-1" });
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(String(url)).toMatch(
      /^https:\/\/portal\.example\.com\/api\/trpc\/publication\.getPublicationSession/
    );
    expect((init as RequestInit).headers).toMatchObject({
      "x-api-key": "secret",
    });
  });

  it("rejects non-HTTPS portal URLs with a typed error", () => {
    expect(() =>
      createPortalClient({
        apiKey: "secret",
        portalUrl: "http://portal.example.com",
      })
    ).toThrow(PublishingError);
  });
});

describe("publishRelease", () => {
  it("uploads the APK, waits for ingestion, and submits to the store", async () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-release-"));
    const apkPath = path.join(tempDir, "app.apk");
    fs.writeFileSync(apkPath, "apk-bytes");
    const portal = createRecordingPortal(portalResponses);

    try {
      const result = await publishRelease({
        client: createPortalClient({
          apiKey: "secret",
          portalUrl: "https://portal.example.com",
          fetch: portal.fetch,
        }),
        source: { kind: "apk-file", filePath: apkPath, fileName: "app.apk" },
        whatsNew: "Fixes",
        idempotencyKey: "key-1",
      });

      expect(portal.procedures()).toEqual([
        "publication.getGuardianPublishEnabled",
        "publication.createUploadTarget",
        "publication.finalizeUpload",
        "publication.createIngestionSession",
        "publication.getIngestionSession",
        "publication.getPublicationSession",
        "publication.submitToStore",
      ]);
      expect(portal.requests).toHaveLength(8);
      expect(JSON.parse(portal.requests.at(-1)?.body ?? "")).toEqual({
        releaseId: "release-1",
        whatsNew: "Fixes",
      });
      expect(result).toMatchObject({
        releaseId: "release-1",
        publicationSessionId: "session-1",
        ingestionSessionId: "ingestion-1",
        hubspotTicketId: "ticket-1",
      });
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

describe("resumeRelease", () => {
  it("logs the app and version, then submits the stored release", async () => {
    const portal = createRecordingPortal(portalResponses);
    const info = jest.fn();

    await resumeRelease({
      client: createPortalClient({
        apiKey: "secret",
        portalUrl: "https://portal.example.com",
        fetch: portal.fetch,
      }),
      releaseId: "release-1",
      logger: { info },
    });

    expect(portal.procedures()).toEqual([
      "publication.getPublicationSession",
      "publication.getIngestionSession",
      "publication.getGuardianPublishEnabled",
      "publication.submitToStore",
    ]);
    expect(info).toHaveBeenCalledWith(
      "Release details loaded",
      expect.objectContaining({
        androidPackage: "com.example.app",
        versionName: "1.2.3",
      })
    );
    expect(JSON.parse(portal.requests.at(-1)?.body ?? "")).toEqual({
      releaseId: "release-1",
    });
  });

  it("skips submission when the portal already recorded it", async () => {
    const portal = createRecordingPortal({
      ...portalResponses,
      "publication.getPublicationSession": {
        ...portalResponses["publication.getPublicationSession"],
        stage: "Submitted",
        hubspotTicketId: "ticket-1",
      },
    });

    const result = await resumeRelease({
      client: createPortalClient({
        apiKey: "secret",
        portalUrl: "https://portal.example.com",
        fetch: portal.fetch,
      }),
      sessionId: "session-1",
    });

    expect(portal.procedures()).toEqual([
      "publication.getPublicationSession",
      "publication.getIngestionSession",
    ]);
    expect(result.hubspotTicketId).toBe("ticket-1");
  });

  it("submits the release when the release-details lookup fails", async () => {
    const portal = createRecordingPortal({
      ...portalResponses,
      "publication.getIngestionSession": () =>
        new Response("unavailable", { status: 503 }),
    });

    const result = await resumeRelease({
      client: createPortalClient({
        apiKey: "secret",
        portalUrl: "https://portal.example.com",
        fetch: portal.fetch,
      }),
      releaseId: "release-1",
      logger: { info: jest.fn() },
    });

    expect(portal.procedures()).toEqual([
      "publication.getPublicationSession",
      "publication.getIngestionSession",
      "publication.getGuardianPublishEnabled",
      "publication.submitToStore",
    ]);
    expect(result.hubspotTicketId).toBe("ticket-1");
  });
});

describe("publishRelease recovery", () => {
  it("returns the submitted result when cleanup finds the release already submitted", async () => {
    const sessionStages = ["PreparedForMint", "Submitted"];
    const portal = createRecordingPortal({
      ...portalResponses,
      "publication.getPublicationSession": () => ({
        ...portalResponses["publication.getPublicationSession"],
        stage: sessionStages.shift(),
        hubspotTicketId: sessionStages.length === 0 ? "ticket-1" : null,
      }),
      "publication.submitToStore": () =>
        new Response(
          JSON.stringify({ error: { message: "Gateway timeout" } }),
          {
            status: 504,
          }
        ),
      "publication.cleanupRelease": {
        success: true,
        releaseId: "release-1",
        action: "preservedSubmitted",
        message: "Already submitted",
      },
    });

    const result = await publishRelease({
      client: createPortalClient({
        apiKey: "secret",
        portalUrl: "https://portal.example.com",
        fetch: portal.fetch,
      }),
      source: { kind: "apk-url", url: "https://example.com/app.apk" },
      whatsNew: "Fixes",
    });

    expect(portal.procedures()).toEqual([
      "publication.getGuardianPublishEnabled",
      "publication.createIngestionSession",
      "publication.getIngestionSession",
      "publication.getPublicationSession",
      "publication.submitToStore",
      "publication.cleanupRelease",
      "publication.getPublicationSession",
    ]);
    expect(result).toMatchObject({
      releaseId: "release-1",
      hubspotTicketId: "ticket-1",
    });
  });
});

describe("Guardian proposal", () => {
  let wallet: KeyPairSigner;
  let other: Address;
  let app: Address;
  let registry: Address;
  let eventAuthority: Address;
  let config: Address;

  beforeAll(async () => {
    const addressFor = async (seed: number) =>
      (
        await createKeyPairSignerFromPrivateKeyBytes(
          new Uint8Array(32).fill(seed)
        )
      ).address;
    wallet = await createKeyPairSignerFromPrivateKeyBytes(
      new Uint8Array(32).fill(1)
    );
    [other, app, registry, eventAuthority, config] = await Promise.all(
      [2, 3, 4, 5, 6].map(addressFor)
    );
  });

  const toTransaction = (
    instructions: Instruction[],
    feePayer: Address = wallet.address
  ) =>
    getBase64EncodedWireTransaction(
      compileTransaction(
        pipe(
          createTransactionMessage({ version: "legacy" }),
          (message) => setTransactionMessageFeePayer(feePayer, message),
          (message) =>
            setTransactionMessageLifetimeUsingBlockhash(
              {
                blockhash:
                  "4uQeVj5tqViQh7yWWGStvkEG1Zmhx6uasJtWCJziofM" as Blockhash,
                lastValidBlockHeight: 100n,
              },
              message
            ),
          (message) =>
            appendTransactionMessageInstructions(instructions, message)
        )
      )
    );

  const cancelRelease = () =>
    toTransaction([
      getCancelReleaseInstruction({
        authority: createNoopSigner(wallet.address),
        app,
        registry,
        eventAuthority,
      }) as Instruction,
    ]);

  const proposeRelease = (funder: Address = wallet.address) =>
    toTransaction([
      getProposeReleaseInstruction({
        funder: createNoopSigner(funder),
        authority: createNoopSigner(wallet.address),
        app,
        config,
        registry,
        eventAuthority,
        versionCode: 7,
        manifestHash: new Uint8Array(32).fill(9),
        certificateSha256: new Uint8Array(32).fill(8),
      }) as Instruction,
    ]);

  const setAppDeveloper = () =>
    toTransaction([
      getSetAppDeveloperInstruction({
        funder: createNoopSigner(wallet.address),
        authority: createNoopSigner(wallet.address),
        app,
        eventAuthority,
        developer: other,
        allowed: true,
      }) as Instruction,
    ]);

  const guardianPortal = (overrides: Record<string, unknown>) =>
    createRecordingPortal({
      ...portalResponses,
      "publication.getGuardianPublishEnabled": true,
      "publication.submitGuardianTransaction": () => ({
        transactionSignature: "signature",
      }),
      "publication.cleanupRelease": {
        success: true,
        releaseId: "release-1",
        action: "deleted",
        message: "Deleted",
      },
      ...overrides,
    });

  const clientFor = (portal: ReturnType<typeof createRecordingPortal>) =>
    createPortalClient({
      apiKey: "secret",
      portalUrl: "https://portal.example.com",
      fetch: portal.fetch,
    });

  const bodiesOf = (
    portal: ReturnType<typeof createRecordingPortal>,
    procedure: string
  ) =>
    portal.requests
      .filter(({ url }) => url.includes(`/trpc/${procedure}`))
      .map(({ body }) => JSON.parse(body));

  it("signs and submits each batch, then submits to the store", async () => {
    const batches = [
      [cancelRelease()],
      [proposeRelease(), proposeRelease()],
      [],
    ];
    const portal = guardianPortal({
      "publication.prepareGuardianReleaseTransactions": () => ({
        transactions: batches.shift(),
      }),
    });

    await publishRelease({
      client: clientFor(portal),
      source: { kind: "apk-url", url: "https://example.com/app.apk" },
      whatsNew: "Fixes",
      signer: wallet,
    });

    expect(portal.procedures()).toEqual([
      "publication.getGuardianPublishEnabled",
      "publication.createIngestionSession",
      "publication.getIngestionSession",
      "publication.getPublicationSession",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitGuardianTransaction",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitGuardianTransaction",
      "publication.submitGuardianTransaction",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitToStore",
    ]);
    expect(
      bodiesOf(portal, "publication.prepareGuardianReleaseTransactions")
    ).toEqual(
      Array(3).fill({ releaseId: "release-1", proposerAddress: wallet.address })
    );

    const publicKey = await getPublicKeyFromAddress(wallet.address);
    const submitted = bodiesOf(portal, "publication.submitGuardianTransaction");
    expect(submitted).toHaveLength(3);
    for (const { releaseId, signedTransaction } of submitted) {
      expect(releaseId).toBe("release-1");
      const transaction = getTransactionDecoder().decode(
        Buffer.from(signedTransaction, "base64")
      );
      const signature = transaction.signatures[wallet.address];
      expect(signature).toBeTruthy();
      expect(
        await verifySignature(publicKey, signature!, transaction.messageBytes)
      ).toBe(true);
    }
  });

  it("needs no signer and prepares nothing when Guardian publishing is off", async () => {
    const portal = createRecordingPortal(portalResponses);

    await publishRelease({
      client: clientFor(portal),
      source: { kind: "apk-url", url: "https://example.com/app.apk" },
      whatsNew: "Fixes",
    });

    expect(portal.procedures()).toEqual([
      "publication.getGuardianPublishEnabled",
      "publication.createIngestionSession",
      "publication.getIngestionSession",
      "publication.getPublicationSession",
      "publication.submitToStore",
    ]);
  });

  it("fails before uploading when Guardian publishing is on and no signer is given", async () => {
    const portal = guardianPortal({});

    const thrown = await publishRelease({
      client: clientFor(portal),
      source: { kind: "apk-url", url: "https://example.com/app.apk" },
      whatsNew: "Fixes",
    }).catch((error: unknown) => error);

    expect(thrown).toBeInstanceOf(PublishingError);
    expect((thrown as PublishingError).code).toBe("SIGNER_REQUIRED");
    expect(portal.procedures()).toEqual([
      "publication.getGuardianPublishEnabled",
    ]);
  });

  it.each([
    [
      "an instruction the portal never sends",
      () => [setAppDeveloper()],
      "holds a SetAppDeveloper instruction",
    ],
    ["another funder", () => [proposeRelease(other)], "as funder"],
    ["another fee payer", () => [toTransaction([], other)], "is paid by"],
  ])(
    "refuses to sign a batch with %s and keeps the release",
    async (_label, batch, reason) => {
      const portal = guardianPortal({
        "publication.prepareGuardianReleaseTransactions": () => ({
          transactions: batch(),
        }),
      });

      const thrown = await publishRelease({
        client: clientFor(portal),
        source: { kind: "apk-url", url: "https://example.com/app.apk" },
        whatsNew: "Fixes",
        signer: wallet,
      }).catch((error: unknown) => error);

      expect((thrown as PublishingError).code).toBe("GUARDIAN_PROPOSAL_FAILED");
      expect((thrown as Error).message).toContain(reason);
      expect(portal.procedures()).toEqual([
        "publication.getGuardianPublishEnabled",
        "publication.createIngestionSession",
        "publication.getIngestionSession",
        "publication.getPublicationSession",
        "publication.prepareGuardianReleaseTransactions",
      ]);
    }
  );

  it("keeps the release and passes the relay error on when a transaction fails", async () => {
    const portal = guardianPortal({
      "publication.prepareGuardianReleaseTransactions": () => ({
        transactions: [proposeRelease()],
      }),
      "publication.submitGuardianTransaction": () =>
        new Response(
          JSON.stringify({
            error: {
              message:
                "Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.",
            },
          }),
          { status: 400 }
        ),
    });

    const thrown = await publishRelease({
      client: clientFor(portal),
      source: { kind: "apk-url", url: "https://example.com/app.apk" },
      whatsNew: "Fixes",
      signer: wallet,
    }).catch((error: unknown) => error);

    expect((thrown as Error).message).toBe(
      "Guardian proposal failed: publication.submitGuardianTransaction: Transaction simulation failed: Attempt to debit an account but found no record of a prior credit.\n" +
        "The release release-1 was kept. Fix the cause, then run `dapp-store resume --release-id release-1 --keypair <path>`."
    );
    expect(portal.procedures()).toEqual([
      "publication.getGuardianPublishEnabled",
      "publication.createIngestionSession",
      "publication.getIngestionSession",
      "publication.getPublicationSession",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitGuardianTransaction",
    ]);
  });

  it("prepares the batch again after a stale blockhash", async () => {
    const batches = [[proposeRelease()], [proposeRelease()], []];
    const submissions = [
      () =>
        new Response(
          JSON.stringify({ error: { message: "Blockhash not found" } }),
          { status: 400 }
        ),
      () => ({ transactionSignature: "signature" }),
    ];
    const portal = guardianPortal({
      "publication.prepareGuardianReleaseTransactions": () => ({
        transactions: batches.shift(),
      }),
      "publication.submitGuardianTransaction": () => submissions.shift()!(),
    });

    await resumeRelease({
      client: clientFor(portal),
      releaseId: "release-1",
      signer: wallet,
    });

    expect(portal.procedures()).toEqual([
      "publication.getPublicationSession",
      "publication.getIngestionSession",
      "publication.getGuardianPublishEnabled",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitGuardianTransaction",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitGuardianTransaction",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitToStore",
    ]);
  });

  it("runs on resume and submits once the proposal is complete", async () => {
    const portal = guardianPortal({
      "publication.prepareGuardianReleaseTransactions": { transactions: [] },
    });

    const result = await resumeRelease({
      client: clientFor(portal),
      releaseId: "release-1",
      signer: wallet,
    });

    expect(portal.procedures()).toEqual([
      "publication.getPublicationSession",
      "publication.getIngestionSession",
      "publication.getGuardianPublishEnabled",
      "publication.prepareGuardianReleaseTransactions",
      "publication.submitToStore",
    ]);
    expect(result.hubspotTicketId).toBe("ticket-1");
  });
});
