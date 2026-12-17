import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_LOCAL_PORTAL_URL,
  DEFAULT_PRODUCTION_PORTAL_URL,
  resolvePortalTargets as resolveCorePortalTargets,
  type PublicationSubmissionDetails,
  type ResolvedPortalTargets,
} from "@solana-mobile/dapp-store-publishing-tools";

export { DEFAULT_LOCAL_PORTAL_URL, DEFAULT_PRODUCTION_PORTAL_URL };
export type { ResolvedPortalTargets };

export const DEFAULT_API_KEY_ENV = "DAPP_STORE_API_KEY";
export const DEFAULT_REVIEW_DEMO_PASSWORD_ENV =
  "DAPP_STORE_REVIEW_DEMO_PASSWORD";
export const UPDATED_PUBLISHING_CLI_DOCS_URL =
  "https://docs.solanamobile.com/dapp-store/publishing-cli";

export type SubmissionDetailsCliOptions = {
  reviewNotes?: string;
  reviewActivationCode?: string;
  reviewDemoUsername?: string;
  reviewDemoPasswordEnv?: string;
  reviewContactEmail?: string;
  reviewContactHandle?: string;
  releaseTiming?: "manual" | "automatic";
  releaseAt?: string;
};

export type NewVersionCliOptions = SubmissionDetailsCliOptions & {
  apkFile?: string;
  apkUrl?: string;
  whatsNew?: string;
  portalUrl?: string;
  apiKeyEnv?: string;
  apiKeyStdin?: boolean;
  keypair?: string;
  rpcUrl?: string;
  localDev?: boolean;
  skipSelfUpdate?: boolean;
  idempotencyKey?: string;
  dappId?: string;
  verbose?: boolean;
};

export type ResumeCliOptions = SubmissionDetailsCliOptions & {
  releaseId?: string;
  sessionId?: string;
  resumeRelease?: string;
  resumeSession?: string;
  portalUrl?: string;
  apiKeyEnv?: string;
  apiKeyStdin?: boolean;
  keypair?: string;
  rpcUrl?: string;
  localDev?: boolean;
  skipSelfUpdate?: boolean;
  verbose?: boolean;
};

export function resolveSubmissionDetails(
  input: SubmissionDetailsCliOptions,
  now: number = Date.now()
): PublicationSubmissionDetails | undefined {
  const demoUsername = input.reviewDemoUsername?.trim() || undefined;
  const reviewInfo = {
    notes: input.reviewNotes?.trim() || undefined,
    activationCode: input.reviewActivationCode?.trim() || undefined,
    demoUsername,
    demoPassword: demoUsername
      ? process.env[
          input.reviewDemoPasswordEnv ?? DEFAULT_REVIEW_DEMO_PASSWORD_ENV
        ] || undefined
      : undefined,
    contactEmail: input.reviewContactEmail?.trim() || undefined,
    contactHandle: input.reviewContactHandle?.trim() || undefined,
  };
  const hasReviewInfo = Object.values(reviewInfo).some(Boolean);

  if (
    reviewInfo.contactEmail &&
    !/^[^\s@.]+(\.[^\s@.]+)*@[^\s@.]+(\.[^\s@.]+)*\.[a-z]{2,}$/i.test(
      reviewInfo.contactEmail
    )
  ) {
    throw new Error("`--review-contact-email` must be an email address.");
  }

  for (const [flag, value, max] of [
    ["--review-notes", reviewInfo.notes, 4000],
    ["--review-activation-code", reviewInfo.activationCode, 200],
    ["--review-demo-username", reviewInfo.demoUsername, 200],
    ["The demo password", reviewInfo.demoPassword, 200],
    ["--review-contact-email", reviewInfo.contactEmail, 320],
    ["--review-contact-handle", reviewInfo.contactHandle, 200],
  ] as const) {
    if (value && value.length > max) {
      throw new Error(`${flag} must be at most ${max} characters.`);
    }
  }

  let releaseTiming: PublicationSubmissionDetails["releaseTiming"];
  if (input.releaseAt) {
    if (input.releaseTiming === "manual") {
      throw new Error(
        "`--release-at` releases automatically; it cannot be used with `--release-timing manual`."
      );
    }
    const parts =
      /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/i.exec(
        input.releaseAt
      );
    const releaseAt = Date.parse(input.releaseAt);
    const [year, month, day] = (parts ?? []).slice(1, 4).map(Number);
    const calendarDate = new Date(Date.UTC(year, month - 1, day));
    if (
      !parts ||
      Number.isNaN(releaseAt) ||
      calendarDate.getUTCMonth() !== month - 1 ||
      calendarDate.getUTCDate() !== day
    ) {
      throw new Error(
        "`--release-at` must be an ISO 8601 date-time with a time zone, for example 2027-01-15T17:00:00Z."
      );
    }
    if (releaseAt <= now) {
      throw new Error("`--release-at` must be in the future.");
    }
    releaseTiming = {
      mode: "Automatic",
      notBefore: new Date(releaseAt).toISOString(),
    };
  } else if (input.releaseTiming) {
    releaseTiming = {
      mode: input.releaseTiming === "manual" ? "Manual" : "Automatic",
    };
  }

  if (!hasReviewInfo && !releaseTiming) {
    return undefined;
  }

  return {
    ...(hasReviewInfo
      ? { reviewInfo: { ...reviewInfo, signInRequired: Boolean(demoUsername) } }
      : {}),
    ...(releaseTiming ? { releaseTiming } : {}),
  };
}

export function resolvePortalTargets(input: {
  portalUrl?: string;
  localDev?: boolean;
}): ResolvedPortalTargets {
  return resolveCorePortalTargets({
    portalUrl: input.portalUrl ?? process.env.DAPP_STORE_PORTAL_URL,
    localDev: input.localDev,
  });
}

export function validateNewVersionArgs(input: NewVersionCliOptions): void {
  const apkSourceCount = (input.apkFile ? 1 : 0) + (input.apkUrl ? 1 : 0);
  if (apkSourceCount !== 1) {
    throw new Error("Specify exactly one of `--apk-file` or `--apk-url`.");
  }

  if (!input.whatsNew || input.whatsNew.trim().length === 0) {
    throw new Error("`--whats-new` is required.");
  }

  if (!input.keypair || input.keypair.trim().length === 0) {
    throw new Error("`--keypair` is required.");
  }

  if (input.apkFile) {
    const apkPath = path.resolve(input.apkFile);
    if (!fs.existsSync(apkPath)) {
      throw new Error(`APK file not found: ${apkPath}`);
    }
  }

  if (input.apkUrl) {
    let parsed: URL;
    try {
      parsed = new URL(input.apkUrl);
    } catch {
      throw new Error("`--apk-url` must be a valid HTTPS URL.");
    }

    if (parsed.protocol !== "https:") {
      throw new Error("`--apk-url` must use HTTPS.");
    }
  }
}

export function validateResumeArgs(input: ResumeCliOptions): void {
  const releaseId = resolveResumeTarget(
    input.releaseId,
    input.resumeRelease,
    "--release-id",
    "--resume-release"
  );
  const sessionId = resolveResumeTarget(
    input.sessionId,
    input.resumeSession,
    "--session-id",
    "--resume-session"
  );
  const resumeTargetCount = (releaseId ? 1 : 0) + (sessionId ? 1 : 0);
  if (resumeTargetCount !== 1) {
    throw new Error("Specify exactly one of `--release-id` or `--session-id`.");
  }

  if (!input.keypair || input.keypair.trim().length === 0) {
    throw new Error("`--keypair` is required.");
  }
}

function resolveResumeTarget(
  primary?: string,
  alias?: string,
  primaryLabel?: string,
  aliasLabel?: string
): string | undefined {
  const trimmedPrimary = primary?.trim();
  const trimmedAlias = alias?.trim();

  if (trimmedPrimary && trimmedAlias && trimmedPrimary !== trimmedAlias) {
    throw new Error(
      `Conflicting values were provided for ${primaryLabel} and ${aliasLabel}.`
    );
  }

  return trimmedPrimary ?? trimmedAlias;
}

export async function resolveApiKey(input: {
  apiKeyEnv?: string;
  apiKeyStdin?: boolean;
}): Promise<string> {
  const envVarName = input.apiKeyEnv ?? DEFAULT_API_KEY_ENV;

  if (input.apiKeyStdin) {
    return await readSecretFromStdin();
  }

  const envValue = process.env[envVarName]?.trim();
  if (envValue) {
    return envValue;
  }

  throw new Error(
    withUpdatedCliDocs(
      `Portal API key is required. Set ${envVarName} or pass --api-key-stdin.`
    )
  );
}

export function formatUpdatedCliUsageError(message: string): string {
  return withUpdatedCliDocs(normalizeCliErrorMessage(message));
}

async function readSecretFromStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new Error(withUpdatedCliDocs("No API key was piped into stdin."));
  }

  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.from(chunk));
  }

  const value = Buffer.concat(chunks).toString("utf8").trim();
  if (!value) {
    throw new Error(withUpdatedCliDocs("No API key was provided on stdin."));
  }

  return value;
}

function withUpdatedCliDocs(message: string): string {
  return [
    message,
    "",
    "The publishing CLI has changed. See the updated usage guide:",
    UPDATED_PUBLISHING_CLI_DOCS_URL,
  ].join("\n");
}

function normalizeCliErrorMessage(message: string): string {
  const normalized = message.replace(/^error:\s*/i, "").trim();
  if (normalized.length === 0) {
    return "Invalid CLI arguments.";
  }

  const sentence = normalized.endsWith(".") ? normalized : `${normalized}.`;
  return sentence.charAt(0).toUpperCase() + sentence.slice(1);
}
