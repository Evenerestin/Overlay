# overlay

An Electron application with React and TypeScript

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [Biome](https://marketplace.visualstudio.com/items?itemName=biomejs.biome)

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Test

```bash
$ npm run test        # vitest unit tests
$ npm run test:e2e    # playwright e2e (requires `npm run build` first)
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

## Releasing

Pushing a tag matching `v*` (e.g. `v1.0.0`) triggers `.github/workflows/release.yml`, which builds and publishes signed installers for Windows/Mac/Linux to GitHub Releases via electron-builder. Auto-updates are wired through `electron-updater`, pointed at this repo (see `electron-builder.yml`'s `publish` block and `dev-app-update.yml`).

### Code signing and notarization

electron-builder skips signing/notarization automatically (with a log warning, not a failure) when the relevant secrets below aren't configured — so the release workflow runs fine without them, it just produces unsigned installers. To ship signed builds, add these as repository secrets:

| Secret | Platform | Purpose |
| --- | --- | --- |
| `WIN_CSC_LINK` / `WIN_CSC_KEY_PASSWORD` | Windows | Base64-encoded `.pfx` code-signing certificate + its password. Needed to avoid SmartScreen warnings on install. |
| `MAC_CSC_LINK` / `MAC_CSC_KEY_PASSWORD` | macOS | Base64-encoded Developer ID Application `.p12` certificate + its password. |
| `APPLE_ID` / `APPLE_APP_SPECIFIC_PASSWORD` / `APPLE_TEAM_ID` | macOS | Apple ID with an active paid Apple Developer Program membership, an [app-specific password](https://support.apple.com/en-us/102654), and your team ID — required for notarization. |

`GH_TOKEN` (the release workflow's `secrets.GITHUB_TOKEN`) is provided automatically by GitHub Actions and doesn't need to be added manually.
