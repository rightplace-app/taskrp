# Task

Organize tickets and sub-tickets in a list or on a Kanban board. Each Task Applet has its own board.

Applet id: `@rightplace/task`.

This repository holds the Applet's source and its history from the RightPlace Core Applets workspace. It holds no release package.

## Not in this repository yet

This source does not build from this repository alone. It imports, or is built with, the following, which are not included here.

Workspace packages:

- `@rightplace/applet-build`
- `@rightplace/applet-host-compat`
- `@rightplace/applet-sdk`
- `@rightplace/smart-table`
- `@rightplace/ui`
- `rp-applet-guest` (Rust crate, the guest SDK of the Applet's methods)

Shared folders of the workspace (`shared/`):

- `shared/email/`

Build setup:

- the workspace `package.json` and lockfile (third-party dependency versions) and `tsconfig.json` (path aliases)
- the workspace-root test configuration `vite.config.ts`, which this folder's `package.json` test script uses; this folder's own Vite configuration also points at paths two levels up
- the Rust methods build script (`shared-native/build-rust-methods.mjs`) and the workspace `.cargo/config.toml`, which locates the guest crate

## License

Apache License 2.0. See [LICENSE](LICENSE).
