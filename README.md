# `@hebilicious/acidcat-nuxt`

[![CI](https://github.com/Hebilicious/acidcat-nuxt/actions/workflows/ci.yml/badge.svg)](https://github.com/Hebilicious/acidcat-nuxt/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/@hebilicious/acidcat-nuxt)](https://www.npmjs.com/package/@hebilicious/acidcat-nuxt)

Nuxt 4.7 and Nuxt 5 module for [AcidCat](https://github.com/Hebilicious/acidcat), supporting both `@acid-cat/core-ts` and `@acid-cat/core-effect`.

- Validates the catalog at build time and generates target-scoped `#acid-cat` declarations.
- Mounts portable HTTP (`/_acidcat`) and MCP (`/mcp`) server routes, with opt-in WebSocket event streaming across Nitro v2 and Nitro v3.
- Forwards read-only SSR calls in-process with cookies, provides reactive Vue composables (`useCapability`, `useEvent`, `useWebMcp`), and installs WebMCP in the browser with activity tracking.

See [modules/acidcat/README.md](modules/acidcat/README.md) for installation, configuration, server handlers, composables, WebMCP, and opt-in WebSocket events.

## Develop

```sh
proto install
pnpm install
moon run app:verify
moon run acidcat:dev
```
