
# dApp Publishing CLI

Portal-backed CLI for Solana Mobile dApp version publishing.

The legacy config-driven `init`, `create`, `validate`, and direct
`publish submit|update|remove|support` flows are no longer part of the active
CLI surface. The supported entrypoints are:

```bash
dapp-store --apk-file ./app.apk --whats-new "Bug fixes"
dapp-store --apk-url https://example.com/app.apk --whats-new "Bug fixes"
```

Api key:
Can be obtained from https://publish.solanamobile.com/dashboard/settings/api-keys



```bash
# API key from env
export DAPP_STORE_API_KEY=...
# Or read the API key from stdin
printf '%s' "$DAPP_STORE_API_KEY" | dapp-store ...

```

The CLI expects a signer keypair path and a portal API key. For
the default publish flow, the target app is inferred from the APK package name by the
portal. That same portal flow handles both the first release for an existing
portal app and later updates; the CLI does not need a separate mode for
those cases. The app itself must already exist in the portal and already
have its App NFT. Solana RPC submission is
handled by the portal backend, so the publication workflow does not require a
separate RPC URL.

This means you do not need to pass a dApp id for version publications. The
portal extracts the APK metadata, matches the Android package name to the
existing app, and creates the next release for that app.

## Review information and release timing

Tell reviewers how to test the release and choose when it goes live:

```bash
export DAPP_STORE_REVIEW_DEMO_PASSWORD=...  # only needed with --review-demo-username
dapp-store --apk-file ./app.apk --whats-new "Bug fixes" \
  --review-notes "Enter the activation code on the first screen" \
  --review-activation-code REVIEW \
  --review-demo-username reviewer@example.com \
  --review-contact-email team@example.com \
  --release-at 2027-01-15T17:00:00Z
```

- `--review-notes`, `--review-activation-code`, `--review-demo-username`,
  `--review-contact-email` and `--review-contact-handle` are shown to the
  reviewers. The demo password is read from `DAPP_STORE_REVIEW_DEMO_PASSWORD`
  (or the variable named by `--review-demo-password-env`), never from a flag.
  Without one, the portal keeps your previous release's password for the same
  username.
- Pass every review flag you want kept: they replace the review information
  saved for the release, they are not merged with it.
- `--release-timing manual` waits for you to press **Release now** in the
  portal after approval; `--release-timing automatic` goes live as soon as it
  is approved; `--release-at <ISO 8601 date-time>` goes live automatically, no
  earlier than that time.
- Release timing only applies before the app first goes live. Updates to an
  app already on the Store go live as soon as they are approved.
- The details are saved on the release before the onchain steps, so
  `dapp-store resume` keeps them. Pass the flags again on `resume` to change
  them; once the release is submitted they can no longer change, and `resume`
  leaves them as they are.
