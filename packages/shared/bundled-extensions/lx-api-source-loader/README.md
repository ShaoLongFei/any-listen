# Bundled development Loader 0.1.7-bundled.1

This is an application-distributed fork, **not an upstream-signed Loader release**. The offline build uses the checked-in TypeScript and the workspace lock (esbuild 0.28.2, message2call 2.0.3). From the repository root:

```sh
node packages/shared/bundled-extensions/lx-api-source-loader/build.cjs
node packages/shared/bundled-extensions/lx-api-source-loader/build.cjs --check
```

Fresh installs verify the SHA-256 of the official v0.1.7 ALIX, then use the normal ALIX signature verifier. The installer keeps the base's grants, resources, and signed isolate preload, replaces the main entry with the pinned build, removes the checkbox limit of three, labels the derived version, and clears the upstream signer. The display name and profile receipt identify the bundled development source. An existing receipt, exact installed path, manifest digest, and code digests are required to recognize the runtime on reload. Executable bytes are checked again before VM entry. A matching ID alone neither grants an increased isolate budget nor selects the script protocol.

Existing profiles are **not** automatically migrated: the older global seed marker does not establish the provenance of an individual extension. Installed user versions, disabled extensions, disabled scripts and uninstalled extensions remain as configured. A fresh disposable profile exercises the fork without touching an existing installation.

The fork registers `enumerate` and `resolve` handlers in its VM. They return only enabled, initialized script capabilities, and resolve only the requested script and quality. The host validates the returned URL before starting the normal media probe. The original platform-level music URL action remains available for serial fallback. Script discovery uses eager activation of enabled scripts, not a lazy three-isolate pool; the application separately bounds concurrent racing requests.

Strict offline integration check (requires the normal app build's extension preload):

```sh
node --unhandled-rejections=strict --import ./packages/shared/scripts/node_modules/tsx/dist/loader.mjs --test packages/shared/app/modules/worker/extensionService/install.test.cjs
```
