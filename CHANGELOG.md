# Changelog

All notable changes to `@relintio/nuxt` will be documented in this file.

## [1.2.0] - 2026-08-14

### Changed

- The engine floor moved to `@relintio/agent` 0.12.7, which is the first release
  that answers a crawler claim and the VPN shield from the published address
  ranges rather than from reverse DNS alone. This module decides neither
  question itself and has no resolver of its own, so what it enforces is
  whichever agent an install resolves; a floor below that release let a Nuxt
  install answer differently from the rest of the fleet about the same visitor.
- `MODULE_VERSION` reports the version the module actually ships as. It had been
  left at `1.0.0` through two releases.

### Added

- The Nitro middleware is now driven through the cross-runtime parity suite over
  the published range table, so a release that stops reaching the agent's answer
  fails rather than passing quietly.
