# Code-signing checklist

A step-by-step list for turning on signed releases and checking that a build
really is signed. [CODE-SIGNING.md](CODE-SIGNING.md) explains the why and
the costs; this page is the to-do list.

## Where things stand today

- **No signing credentials are set.** As of December 2026 the repository has
  none of the signing secrets below (`gh secret list` shows only the fee,
  admin and Cloudflare ones). Every release so far is unsigned.
- **macOS builds are ad-hoc signed.** `scripts/afterPack.cjs` re-seals the
  app with `codesign --sign -` when `CSC_LINK` is absent, so Apple silicon
  doesn’t report it as damaged on its own. Gatekeeper still blocks a
  download until the user clears the quarantine flag (the `xattr` step in the
  README).
- **Windows builds are unsigned.** SmartScreen warns on first run.
- **The workflow is ready.** `.github/workflows/release.yml` turns signing on
  by itself once the secrets exist; nothing in the code or config has to
  change. The hardened runtime and entitlements
  (`resources/entitlements.mac.plist`) that notarization needs are already on.
- **Every build has checksums and provenance.** `SHA256SUMS.txt` and GitHub
  build attestations are published with each release, signed or not.

## macOS: Developer ID and notarization

The release workflow passes these only to the macOS job.

- [ ] Join the Apple Developer Program (individual or organization).
- [ ] Create a **Developer ID Application** certificate. Not “Apple
      Development” and not “Mac App Distribution”: those can’t sign apps
      shipped outside the App Store.
- [ ] Export it from Keychain Access *with its private key* as a `.p12`, with
      a strong password.
- [ ] Base64-encode it: `base64 -i cert.p12 | pbcopy`.
- [ ] Create an app-specific password for the Apple ID at account.apple.com.
- [ ] Find the 10-character Team ID under Membership in the developer account.
- [ ] Add the repository **secrets** (Settings → Secrets and variables →
      Actions):

| Secret | What it is | Without it |
|---|---|---|
| `CSC_LINK` | The base64 `.p12` | The app is ad-hoc signed only |
| `CSC_KEY_PASSWORD` | The `.p12` password | Signing fails |
| `APPLE_ID` | The Apple ID email | Signed but not notarized |
| `APPLE_APP_SPECIFIC_PASSWORD` | The app-specific password | Notarization fails |
| `APPLE_TEAM_ID` | The Team ID | Notarization fails |

  Set all five together. `CSC_LINK` alone gives a signed app that Gatekeeper
  still rejects, because it isn’t notarized.

- [ ] Run **Build desktop installers** by hand with the version left blank.
      That builds the installers as workflow artifacts without cutting a
      release.
- [ ] In the macOS job’s log, under “Configure code signing”, look for both
      “Signing certificate present” and “Apple credentials present”.
- [ ] Download the `goldfelty-macOS` artifact and check it on a Mac (below).

### Checking a macOS build

Copy the app out of the `.dmg` into `/Applications` first, then:

```sh
APP="/Applications/Goldfelty Portfolio Manager.app"

# The signature is intact and covers every nested helper.
codesign --verify --deep --strict --verbose=2 "$APP"

# Signed by your Developer ID, with the hardened runtime.
# Look for "Authority=Developer ID Application: <your name> (<TEAMID>)",
# your TeamIdentifier, and "flags=0x10000(runtime)".
codesign -dv --verbose=4 "$APP" 2>&1 | grep -E 'Authority|TeamIdentifier|flags'

# Gatekeeper accepts it. Expect "accepted" and "source=Notarized Developer ID".
spctl --assess --type execute --verbose=4 "$APP"

# The notarization ticket is stapled, so it opens offline too.
xcrun stapler validate "$APP"
```

An ad-hoc build shows `Signature=adhoc` and no `Authority` lines, and `spctl`
rejects it. The `.dmg` file itself isn’t signed (electron-builder’s default);
Gatekeeper checks the app inside it. Do the same checks on the app from the
`-mac.zip`, which is what the in-app updater downloads.

Once releases are signed, the README’s `xattr` instructions can go.

## Windows: Azure Trusted Signing

The workflow signs the Windows build when `AZURE_CLIENT_ID` is set, and then
passes every value below to electron-builder. Set them all together: a
missing variable reaches the signing step as an empty setting.

- [ ] Create a Trusted Signing account in the Azure portal and note its region
      endpoint (for example `https://eus.codesigning.azure.net`).
- [ ] Complete identity validation for the person or organization.
- [ ] Create a **Public Trust** certificate profile.
- [ ] Create an app registration in Microsoft Entra ID with a client secret,
      and give it the *Trusted Signing Certificate Profile Signer* role on the
      signing account.
- [ ] Add the repository **secrets**: `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`,
      `AZURE_CLIENT_SECRET`.
- [ ] Add the repository **variables** (the Variables tab, not Secrets):
      `AZURE_SIGNING_ENDPOINT`, `AZURE_SIGNING_ACCOUNT`,
      `AZURE_CERTIFICATE_PROFILE`, and `AZURE_PUBLISHER_NAME`, the name on
      the certificate exactly as validated.
- [ ] Run **Build desktop installers** by hand with the version left blank,
      and look for “Azure Trusted Signing credentials present” in the Windows
      job’s log.
- [ ] Download the `goldfelty-Windows` artifact and check it on Windows
      (below).

### Checking a Windows build

In PowerShell, for both the `-setup.exe` and the `-portable.exe`, and for
`Goldfelty Portfolio Manager.exe` once installed (under
`%LOCALAPPDATA%\Programs\`):

```powershell
Get-AuthenticodeSignature '.\Goldfelty Portfolio Manager-1.3.0-x64-setup.exe' |
  Format-List Status, StatusMessage, SignerCertificate, TimeStamperCertificate
```

Expect `Status : Valid`, your validated name in the signer’s subject, and a
timestamp certificate. With the Windows SDK installed,
`signtool verify /pa /v <file>` gives the same answer in more detail. File
Explorer shows it too: Properties → Digital Signatures.

A signed installer can still get a SmartScreen prompt for a while: reputation
builds up as people download it.

## Linux

Neither the `.deb`, the `.rpm` nor the AppImage is signed, and there’s no
package repository. The checksums and attestations below are what a Linux user
can check.

## Checking any download

From a folder holding the downloads and the release’s `SHA256SUMS.txt`:

```sh
shasum -a 256 -c SHA256SUMS.txt --ignore-missing
gh attestation verify "<file>" --repo gceoale/goldfelty-portfolio-manager
```

The attestation check fails for a file altered anywhere after the build, even
if the checksum file was changed to match.

## Not set up

- Notarizing with an App Store Connect API key (`APPLE_API_KEY`) instead of an
  Apple ID. electron-builder supports it, but the workflow doesn’t pass those
  variables.
- Signing the `.dmg` itself.
- GPG-signed Linux packages or an apt/dnf repository.
