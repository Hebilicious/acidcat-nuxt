import { existsSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import path from "node:path";

import { generate } from "@acid-cat/cli";
import {
  addImportsDir,
  addNitroPlugin,
  addPlugin,
  addServerHandler,
  addServerTemplate,
  addTemplate,
  addTypeTemplate,
  createResolver,
  defineNuxtModule,
  resolvePath,
  useLogger,
} from "@nuxt/kit";
import type { Nuxt } from "@nuxt/schema";

import {
  joinBasePath,
  resolveTargets,
  validateCatalogText,
} from "./catalog-config.ts";
import type {
  ClientModuleOption,
  HttpModuleOption,
  McpModuleOption,
  WebMcpModuleOption,
} from "./catalog-config.ts";
import type { ConfiguredAllowedOrigins } from "./runtime/server/define.ts";

export type {
  ClientModuleOption,
  HttpModuleOption,
  McpModuleOption,
  WebMcpModuleOption,
} from "./catalog-config.ts";
export type { ConfiguredAllowedOrigins } from "./runtime/server/define.ts";

export type AcidCatCore = "ts" | "effect";

export interface ModuleOptions {
  /** Path to the AcidCat catalog JSON file, relative to `rootDir` or absolute. */
  catalog?: string | undefined;
  /** Path to the server entry exporting `defineAcidCatServer(...)`. Defaults to `"server/acidcat"`. */
  server?: string | undefined;
  /** Which AcidCat TypeScript core the app uses. Defaults to `"ts"`. */
  core?: AcidCatCore | undefined;
  /** HTTP surface settings, or `false` to disable. Defaults to `{ base: "/_acidcat" }`. */
  http?: HttpModuleOption | false | undefined;
  /** MCP surface settings, or `false` to disable. Defaults to `{ path: "/mcp" }` when the catalog has an `mcp` target. */
  mcp?: McpModuleOption | false | undefined;
  /** WebMCP surface settings, or `false` to disable. Derived from the catalog when omitted. */
  webmcp?: WebMcpModuleOption | false | undefined;
  /** Browser client declaration target, or `false` to disable client codegen and plugins. Derived when omitted. */
  client?: ClientModuleOption | false | undefined;
  /** Allowed browser origins for HTTP/MCP POSTs and upgrades. Defaults to `"same-origin"`. */
  allowedOrigins?: ConfiguredAllowedOrigins | undefined;
}

export interface AcidCatPublicRuntimeConfig {
  readonly core: AcidCatCore;
  readonly httpBase: string | null;
  readonly httpWebsocket: boolean;
  readonly mcpPath: string | null;
  readonly clientTarget: string | null;
  readonly webmcpTarget: string | null;
  readonly ssrForwarding: boolean;
}

export interface AcidCatPrivateRuntimeConfig {
  readonly allowedOrigins?: string | readonly string[] | undefined;
}

declare module "nuxt/schema" {
  interface PublicRuntimeConfig {
    acidCat: AcidCatPublicRuntimeConfig;
  }
  interface RuntimeConfig {
    acidCat: AcidCatPrivateRuntimeConfig;
  }
}

function resolveCatalogPath(rootDir: string, catalogOption: string): string {
  return path.isAbsolute(catalogOption)
    ? catalogOption
    : path.resolve(rootDir, catalogOption);
}

function buildServerTemplate(params: {
  readonly serverImport: string;
  readonly defineImport: string;
  readonly httpBase: string | null;
  readonly httpTarget: string | null;
  readonly serveCatalog: boolean;
  readonly mcpPath: string | null;
  readonly mcpTarget: string | null;
  readonly allowedOrigins: ConfiguredAllowedOrigins;
}): string {
  return `import serverDefinition from ${JSON.stringify(params.serverImport)};
import { disposeMcpHandler, resolveAllowedOrigins } from ${JSON.stringify(params.defineImport)};
import { useRuntimeConfig } from "nuxt/server";

const CONFIGURED_ORIGINS = ${JSON.stringify(params.allowedOrigins)};
const HTTP_BASE = ${JSON.stringify(params.httpBase)};
const HTTP_TARGET = ${JSON.stringify(params.httpTarget)};
const SERVE_CATALOG = ${JSON.stringify(params.serveCatalog)};
const MCP_PATH = ${JSON.stringify(params.mcpPath)};
const MCP_TARGET = ${JSON.stringify(params.mcpTarget)};

let closingController = new AbortController();
let httpInstance;
let mcpInstance;

function currentAllowedOrigins(event) {
  const runtime = useRuntimeConfig(event);
  return resolveAllowedOrigins(CONFIGURED_ORIGINS, runtime.acidCat?.allowedOrigins);
}

export function getAcidCatHttp(event) {
  if (HTTP_BASE === null || HTTP_TARGET === null || typeof serverDefinition?.http !== "function") {
    return undefined;
  }
  if (httpInstance === undefined) {
    httpInstance = serverDefinition.http({
      base: HTTP_BASE,
      target: HTTP_TARGET,
      serveCatalog: SERVE_CATALOG,
      allowedOrigins: currentAllowedOrigins(event),
      closing: closingController.signal,
    });
  }
  return httpInstance;
}

export function getAcidCatMcp(event) {
  if (MCP_PATH === null || MCP_TARGET === null || typeof serverDefinition?.mcp !== "function") {
    return undefined;
  }
  if (mcpInstance === undefined) {
    mcpInstance = serverDefinition.mcp({
      path: MCP_PATH,
      target: MCP_TARGET,
      allowedOrigins: currentAllowedOrigins(event),
      closing: closingController.signal,
    });
  }
  return mcpInstance;
}

export async function closeAcidCatServer() {
  closingController.abort();
  const mcp = mcpInstance;
  httpInstance = undefined;
  mcpInstance = undefined;
  closingController = new AbortController();
  await disposeMcpHandler(mcp);
}
`;
}

function registerServerRoutes(params: {
  readonly nuxt: Nuxt;
  readonly resolve: (targetPath: string) => string;
  readonly resolvedTargets: ReturnType<typeof resolveTargets>;
  readonly resolvedServerEntry: string;
  readonly defineImport: string;
  readonly httpBase: string | null;
  readonly mcpPath: string | null;
  readonly allowedOrigins: ConfiguredAllowedOrigins;
}): void {
  const {
    nuxt,
    resolve,
    resolvedTargets,
    resolvedServerEntry,
    defineImport,
    httpBase,
    mcpPath,
    allowedOrigins,
  } = params;

  if (resolvedTargets.http !== undefined || resolvedTargets.mcp !== undefined) {
    addServerTemplate({
      filename: "#acid-cat/server",
      getContents: () =>
        buildServerTemplate({
          serverImport: resolvedServerEntry,
          defineImport,
          httpBase,
          httpTarget: resolvedTargets.http?.target ?? null,
          serveCatalog: resolvedTargets.http?.serveCatalog ?? true,
          mcpPath,
          mcpTarget: resolvedTargets.mcp?.target ?? null,
          allowedOrigins,
        }),
    });
    addTypeTemplate(
      {
        filename: "types/acid-cat-server.d.ts",
        getContents: () =>
          `declare module "#acid-cat/server" {\n` +
          `  export function getAcidCatHttp(event?: import("nuxt/server").RequestEvent): import(${JSON.stringify(defineImport)}).AcidCatServerHttpHandler | undefined;\n` +
          `  export function getAcidCatMcp(event?: import("nuxt/server").RequestEvent): import(${JSON.stringify(defineImport)}).AcidCatServerMcpHandler | undefined;\n` +
          `  export function closeAcidCatServer(): Promise<void>;\n` +
          `}\n`,
      },
      { nitro: true, nuxt: true }
    );

    const closePlugin = resolve("./runtime/server/close");
    addNitroPlugin({ nitro2: closePlugin, nitro3: closePlugin });
  }

  if (resolvedTargets.http !== undefined) {
    const httpHandlerPath = resolve("./runtime/server/http");
    addServerHandler({
      route: resolvedTargets.http.base,
      handler: { nuxt: httpHandlerPath },
    });
    addServerHandler({
      route: `${resolvedTargets.http.base}/**`,
      handler: { nuxt: httpHandlerPath },
    });
    if (resolvedTargets.http.websocket) {
      nuxt.options.nitro.experimental = {
        ...nuxt.options.nitro.experimental,
        websocket: true,
      };
      addServerHandler({
        route: `${resolvedTargets.http.base}/events`,
        handler: {
          nitro2: resolve("./runtime/server/events.nitro2"),
          nitro3: resolve("./runtime/server/events.nitro3"),
        },
      });
    }
  }

  if (resolvedTargets.mcp !== undefined) {
    const mcpHandlerPath = resolve("./runtime/server/mcp");
    addServerHandler({
      route: resolvedTargets.mcp.path,
      handler: { nuxt: mcpHandlerPath },
    });
    addServerHandler({
      route: `${resolvedTargets.mcp.path}/server-card`,
      handler: { nuxt: mcpHandlerPath },
    });
  }
}

function registerClientRuntime(
  core: AcidCatCore,
  webmcpTarget: string | null,
  resolve: (targetPath: string) => string
): void {
  const runtimeRoot =
    core === "effect" ? "./runtime/core-effect" : "./runtime/core-ts";
  addPlugin(resolve(`${runtimeRoot}/plugin`), { append: true });
  addImportsDir(resolve(`${runtimeRoot}/composables`));
  if (webmcpTarget !== null) {
    addPlugin(
      { src: resolve(`${runtimeRoot}/webmcp.client`), mode: "client" },
      { append: true }
    );
  }
}

interface BunTranspilerInstance {
  readonly transformSync: (code: string) => string;
}

type BunTranspilerConstructor = new (options: {
  readonly loader: "ts";
}) => BunTranspilerInstance;

declare global {
  var Bun:
    | {
        readonly Transpiler?: BunTranspilerConstructor | undefined;
      }
    | undefined;
}

function stripCatalogTypes(source: string): string {
  // BOUNDARY: Bun's node:module shim leaves stripTypeScriptTypes undefined at runtime,
  // even though @types/node types it as always present on Node >= 24.
  const nodeStrip: typeof stripTypeScriptTypes | undefined =
    stripTypeScriptTypes;
  if (nodeStrip !== undefined) {
    return nodeStrip(source, { mode: "strip" });
  }
  const Transpiler = globalThis.Bun?.Transpiler;
  if (Transpiler !== undefined) {
    return new Transpiler({ loader: "ts" }).transformSync(source);
  }
  throw new Error(
    "@hebilicious/acidcat-nuxt: runtime does not support TypeScript type stripping (requires Node >= 24 or Bun)."
  );
}

function registerClientCatalogTemplate(params: {
  readonly nuxt: Nuxt;
  readonly core: AcidCatCore;
  readonly clientTarget: string;
  readonly loadAndCheck: () => ReturnType<
    typeof validateCatalogText
  >["catalog"];
}): void {
  const { nuxt, core, clientTarget, loadAndCheck } = params;
  const getCatalogTs = () => {
    const current = loadAndCheck();
    return generate(current, core, { targets: [clientTarget] });
  };
  const catalogTemplate = addTemplate({
    filename: "acid-cat/catalog.ts",
    write: true,
    getContents: getCatalogTs,
  });
  // Nitro v2 (Rollup) skips TypeScript transforms inside node_modules/, which includes
  // Nuxt 4's default buildDir (node_modules/.cache/nuxt/.nuxt). Emit a type-stripped
  // ESM twin alongside a .d.mts re-export and alias Nitro to it so server code can
  // import #acid-cat on both Nitro v2 and Nitro v3 while keeping full TypeScript types.
  const catalogJsTemplate = addTemplate({
    filename: "acid-cat/catalog.mjs",
    write: true,
    getContents: () => stripCatalogTypes(getCatalogTs()),
  });
  addTemplate({
    filename: "acid-cat/catalog.d.mts",
    write: true,
    getContents: () => 'export * from "./catalog";\n',
  });
  nuxt.options.alias["#acid-cat"] = catalogTemplate.dst;
  const runtimeAlias =
    core === "effect" ? "#acid-cat/runtime-effect" : "#acid-cat/runtime-ts";
  nuxt.options.alias[runtimeAlias] = catalogTemplate.dst;
  nuxt.options.nitro.alias = {
    ...nuxt.options.nitro.alias,
    "#acid-cat": catalogJsTemplate.dst,
    [runtimeAlias]: catalogJsTemplate.dst,
  };
}

function isStaticGeneration(nuxt: Nuxt): boolean {
  return (
    nuxt.options.nitro.static === true ||
    ("_generate" in nuxt.options && nuxt.options._generate === true)
  );
}

function setEmptyRuntimeConfig(nuxt: Nuxt, core: AcidCatCore): void {
  nuxt.options.runtimeConfig.public.acidCat = {
    core,
    httpBase: null,
    httpWebsocket: false,
    mcpPath: null,
    clientTarget: null,
    webmcpTarget: null,
    ssrForwarding: false,
  };
  nuxt.options.runtimeConfig.acidCat = {
    allowedOrigins: undefined,
  };
}

function resolvePublicPaths(
  appBaseUrl: string,
  resolvedTargets: ReturnType<typeof resolveTargets>
) {
  return {
    httpBase:
      resolvedTargets.http === undefined
        ? null
        : joinBasePath(appBaseUrl, resolvedTargets.http.base),
    mcpPath:
      resolvedTargets.mcp === undefined
        ? null
        : joinBasePath(appBaseUrl, resolvedTargets.mcp.path),
    clientTarget: resolvedTargets.clientTarget ?? null,
    webmcpTarget: resolvedTargets.webmcp?.target ?? null,
    httpWebsocket: resolvedTargets.http?.websocket === true,
  };
}

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: "@hebilicious/acidcat-nuxt",
    configKey: "acidCat",
    compatibility: { nuxt: ">=4.7.0" },
  },
  defaults: {
    core: "ts",
    server: "server/acidcat",
    allowedOrigins: "same-origin",
  },
  async setup(options, nuxt) {
    const logger = useLogger("@hebilicious/acidcat-nuxt");
    const resolver = createResolver(import.meta.url);
    const resolve = (targetPath: string) => resolver.resolve(targetPath);

    const core: AcidCatCore = options.core ?? "ts";
    const allowedOrigins: ConfiguredAllowedOrigins =
      options.allowedOrigins ?? "same-origin";
    const isGenerate = isStaticGeneration(nuxt);

    if (options.catalog === undefined || options.catalog.trim() === "") {
      setEmptyRuntimeConfig(nuxt, core);
      return;
    }

    const catalogFile = resolveCatalogPath(
      nuxt.options.rootDir,
      options.catalog
    );
    if (!existsSync(catalogFile)) {
      throw new Error(
        `@hebilicious/acidcat-nuxt: catalog file not found at ${catalogFile}.`
      );
    }

    const loadAndCheck = () => {
      const text = readFileSync(catalogFile, "utf-8");
      const { catalog, warnings } = validateCatalogText(text, catalogFile);
      for (const warning of warnings) {
        logger.warn(`@hebilicious/acidcat-nuxt: ${warning}`);
      }
      return catalog;
    };

    const initialCatalog = loadAndCheck();
    const resolvedTargets = resolveTargets(initialCatalog, {
      http: options.http,
      mcp: options.mcp,
      webmcp: options.webmcp,
      client: options.client,
    });

    if (isGenerate && resolvedTargets.http !== undefined) {
      logger.warn(
        "@hebilicious/acidcat-nuxt: static generation (nuxt generate) has no AcidCat server; SSR forwarding is disabled."
      );
    }

    const { httpBase, mcpPath, clientTarget, webmcpTarget, httpWebsocket } =
      resolvePublicPaths(nuxt.options.app.baseURL ?? "/", resolvedTargets);

    nuxt.options.runtimeConfig.public.acidCat = {
      core,
      httpBase,
      httpWebsocket,
      mcpPath,
      clientTarget,
      webmcpTarget,
      ssrForwarding: !isGenerate && httpBase !== null,
    };
    nuxt.options.runtimeConfig.acidCat = {
      allowedOrigins: nuxt.options.runtimeConfig.acidCat?.allowedOrigins,
    };

    if (clientTarget !== null) {
      registerClientCatalogTemplate({
        nuxt,
        core,
        clientTarget,
        loadAndCheck,
      });
    }

    const serverEntrySpec = options.server ?? "server/acidcat";
    const resolvedServerEntry = await resolvePath(serverEntrySpec, {
      cwd: nuxt.options.rootDir,
    });
    const defineImport = resolve("./runtime/server/define");
    nuxt.options.alias["@hebilicious/acidcat-nuxt/server"] = defineImport;
    nuxt.options.nitro.alias = {
      ...nuxt.options.nitro.alias,
      "@hebilicious/acidcat-nuxt/server": defineImport,
    };

    registerServerRoutes({
      nuxt,
      resolve,
      resolvedTargets,
      resolvedServerEntry,
      defineImport,
      httpBase,
      mcpPath,
      allowedOrigins,
    });

    if (clientTarget !== null && resolvedTargets.http !== undefined) {
      registerClientRuntime(core, webmcpTarget, resolve);
    }
  },
});
