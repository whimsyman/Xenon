# Xenon desktop

The desktop app loads the same site as a browser. Its device settings live in **Settings → Desktop app**.

## Offline courses

Offline access starts with all courses selected. Use **Choose courses** to change that list, then **Save selection**. Select every course to automatically include future courses. Clearing the selection keeps the interface, editor, search index and course maps. Turning off offline access removes the downloaded site. Notes, code and account records use separate storage.

Wait for the saved size before disconnecting. A changed selection or site update is verified in a second cache before activation, so it may temporarily need room for both copies. An interrupted refresh leaves the previous download available. **Retry download** resumes verified files. Signing in, syncing and downloading new lessons still require a connection.

## Compilers and the workspace

JavaScript and TypeScript run inside Xenon. Use **Rescan** after installing a supported tool, then enable **Use local compilers**. Only run local code you trust. Local programs have your account permissions.

**Allow Compiler Explorer** controls source submission to godbolt.org, including formatting and fallback after local startup failure. Disable it to prevent these requests. Account sync has its own controls. This setting applies to the computer.

In the Playground, open the project menu to pin a project. Use arrow keys or type a name to navigate menus. Left and right switch focused file tabs. Delete closes the tab without deleting the file. Drag a panel divider or focus it and press an arrow key. Shift changes the step to five percentage points, Home and End use the limits, and Enter restores the default.

## Updates and verification

Version 2.9 and later separate download and restart. A restart first asks every open window to save. If a save fails, keep Xenon open, retry the save or copy your work, then retry the restart.

Run the platform build from this folder with `npm run dist:win`, `npm run dist:linux` or `npm run dist:mac`. The Windows job keeps the installer in `latest.yml` and writes a separate base64 SHA-512 digest beside the portable executable. Publish both the executable and its `.sha512` file. The checksum verifies file integrity against the release metadata. It does not provide publisher authentication.

From the repository root, run the offline regression checks with `node tools/desktop-selftest.cjs` and `node tools/desktop-offline-selftest.cjs`. Run `node tools/runner-selftest.js` to try the installed compilers with small test programs. No installer or live update feed is required.
