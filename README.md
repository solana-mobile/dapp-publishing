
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

The CLI uploads the APK, waits for the portal to process it, and submits the
release for review.

When Guardian publishing is on, the store accepts a release only after its
version has been proposed to the Guardian program onchain. The CLI does that
before submitting, so it also needs the keypair of the app's wallet:

```bash
dapp-store --apk-file ./app.apk --whats-new "Bug fixes" --keypair ./app-wallet.json
```

The keypair signs the proposal transactions and pays their fees and rent, so
the wallet needs a little SOL. The portal relays the transactions to the
chain, so no RPC URL is needed. When Guardian publishing is off, `--keypair`
is optional.

For the default publish flow, the target app is inferred from the APK package
name by the portal. That same portal flow handles both the first release for
an existing portal app and later updates; the CLI does not need a separate
mode for those cases. The app itself must already exist in the portal.

This means you do not need to pass a dApp id for version publications. The
portal extracts the APK metadata, matches the Android package name to the
existing app, and creates the next release for that app.

To finish a publication that stopped before submission, including one whose
Guardian proposal failed:

```bash
dapp-store resume --release-id <release-id> --keypair ./app-wallet.json
```
