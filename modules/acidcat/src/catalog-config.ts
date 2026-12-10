import { check } from "@acid-cat/cli";
import type { CatalogDocument } from "@acid-cat/spec-ts";

export interface HttpModuleOption {
  readonly base?: string | undefined;
  readonly target?: string | undefined;
  readonly serveCatalog?: boolean | undefined;
  readonly websocket?: boolean | undefined;
}

export interface McpModuleOption {
  readonly path?: string | undefined;
  readonly target?: string | undefined;
}

export interface WebMcpModuleOption {
  readonly target?: string | undefined;
}

export interface ClientModuleOption {
  readonly target?: string | undefined;
}

export interface TargetResolutionOptions {
  readonly http?: HttpModuleOption | false | undefined;
  readonly mcp?: McpModuleOption | false | undefined;
  readonly webmcp?: WebMcpModuleOption | false | undefined;
  readonly client?: ClientModuleOption | false | undefined;
}

export interface ResolvedTargets {
  readonly http?:
    | {
        readonly base: string;
        readonly target: string;
        readonly serveCatalog: boolean;
        readonly websocket: boolean;
      }
    | undefined;
  readonly mcp?:
    | {
        readonly path: string;
        readonly target: string;
      }
    | undefined;
  readonly webmcp?:
    | {
        readonly target: string;
      }
    | undefined;
  readonly clientTarget?: string | undefined;
}

export interface ValidatedCatalog {
  readonly catalog: CatalogDocument;
  readonly warnings: readonly string[];
}

export function normalizeRoutePath(routePath: string): string {
  const trimmed = routePath.trim();
  const withLeading = trimmed.startsWith("/") ? trimmed : `/${trimmed}`;
  return withLeading.length > 1 && withLeading.endsWith("/")
    ? withLeading.slice(0, -1)
    : withLeading;
}

export function joinBasePath(appBaseUrl: string, routePath: string): string {
  const normalizedRoute = normalizeRoutePath(routePath);
  const cleanAppBase = appBaseUrl.trim().replace(/\/+$/u, "");
  if (cleanAppBase === "" || cleanAppBase === "/") {
    return normalizedRoute;
  }
  const prefixedAppBase = cleanAppBase.startsWith("/")
    ? cleanAppBase
    : `/${cleanAppBase}`;
  return normalizedRoute === "/"
    ? prefixedAppBase
    : `${prefixedAppBase}${normalizedRoute}`;
}

// BOUNDARY: parse JSON text and validate the full catalog schema via @acid-cat/cli check().
function parseCatalogDocument(
  text: string,
  sourceLabel: string
): ValidatedCatalog {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `@hebilicious/acidcat-nuxt: ${sourceLabel} is not valid JSON: ${message}`,
      { cause: error }
    );
  }
  const report = check(parsed, text);
  if (report.errors.length > 0) {
    throw new Error(
      `@hebilicious/acidcat-nuxt: invalid catalog ${sourceLabel}:\n- ${report.errors.join("\n- ")}`
    );
  }
  // SAFETY: @acid-cat/cli check() validates parsed against schemas/catalog.schema.json and isCatalog before returning zero errors.
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- @acid-cat/cli check() runs isCatalog internally and guarantees CatalogDocument when errors is empty
  const catalog = parsed as CatalogDocument;
  return { catalog, warnings: report.warnings };
}

export function validateCatalogText(
  text: string,
  sourceLabel: string
): ValidatedCatalog {
  return parseCatalogDocument(text, sourceLabel);
}

function targetsWithSurface(
  catalog: CatalogDocument,
  surface: string
): readonly string[] {
  return Object.entries(catalog.targets)
    .filter(([, target]) => target.surfaces.includes(surface))
    .map(([name]) => name);
}

function resolveSingleSurfaceTarget(
  catalog: CatalogDocument,
  surface: string,
  explicit: string | undefined,
  optionName: string,
  required: boolean
): string | undefined {
  if (explicit !== undefined) {
    const target = catalog.targets[explicit];
    if (target === undefined) {
      throw new Error(
        `@hebilicious/acidcat-nuxt: ${optionName}.target "${explicit}" is not defined in catalog.targets.`
      );
    }
    if (!target.surfaces.includes(surface)) {
      throw new Error(
        `@hebilicious/acidcat-nuxt: ${optionName}.target "${explicit}" does not declare the "${surface}" surface (surfaces: ${target.surfaces.join(", ") || "none"}).`
      );
    }
    return explicit;
  }
  const matches = targetsWithSurface(catalog, surface);
  if (matches.length === 1) {
    return matches[0];
  }
  if (matches.length > 1) {
    throw new Error(
      `@hebilicious/acidcat-nuxt: multiple targets declare the "${surface}" surface (${matches.join(", ")}); set acidCat.${optionName}.target explicitly.`
    );
  }
  if (required) {
    throw new Error(
      `@hebilicious/acidcat-nuxt: no target in catalog declares the "${surface}" surface; set acidCat.${optionName}: false or add a "${surface}" target.`
    );
  }
  return undefined;
}

function idsForTarget(
  entries:
    | Readonly<
        Record<string, { readonly audience?: readonly string[] | undefined }>
      >
    | undefined,
  target: string
): readonly string[] {
  return entries === undefined
    ? []
    : Object.entries(entries)
        .filter(([, entry]) => entry.audience?.includes(target) === true)
        .map(([id]) => id);
}

function resolveHttpTarget(
  catalog: CatalogDocument,
  option: TargetResolutionOptions["http"]
): ResolvedTargets["http"] {
  if (option === false) {
    return undefined;
  }
  const httpOption = option ?? {};
  const target = resolveSingleSurfaceTarget(
    catalog,
    "http",
    httpOption.target,
    "http",
    option !== undefined
  );
  if (target === undefined) {
    return undefined;
  }
  return {
    base: normalizeRoutePath(httpOption.base ?? "/_acidcat"),
    target,
    serveCatalog: httpOption.serveCatalog ?? true,
    websocket: httpOption.websocket ?? false,
  };
}

function resolveMcpTarget(
  catalog: CatalogDocument,
  option: TargetResolutionOptions["mcp"]
): ResolvedTargets["mcp"] {
  if (option === false) {
    return undefined;
  }
  const mcpOption = option ?? {};
  const target = resolveSingleSurfaceTarget(
    catalog,
    "mcp",
    mcpOption.target,
    "mcp",
    option !== undefined
  );
  return target === undefined
    ? undefined
    : { path: normalizeRoutePath(mcpOption.path ?? "/mcp"), target };
}

function resolveWebMcpTarget(
  catalog: CatalogDocument,
  option: TargetResolutionOptions["webmcp"]
): ResolvedTargets["webmcp"] {
  if (option === false) {
    return undefined;
  }
  const target = resolveSingleSurfaceTarget(
    catalog,
    "webmcp",
    option?.target,
    "webmcp",
    option !== undefined
  );
  return target === undefined ? undefined : { target };
}

function resolveClientTarget(
  catalog: CatalogDocument,
  option: TargetResolutionOptions["client"],
  webmcp: ResolvedTargets["webmcp"]
): string | undefined {
  if (option === false) {
    if (webmcp !== undefined) {
      throw new Error(
        "@hebilicious/acidcat-nuxt: cannot disable acidCat.client while WebMCP is enabled; set acidCat.webmcp: false as well."
      );
    }
    return undefined;
  }
  const explicitClient = option?.target;
  if (explicitClient !== undefined) {
    if (catalog.targets[explicitClient] === undefined) {
      throw new Error(
        `@hebilicious/acidcat-nuxt: client.target "${explicitClient}" is not defined in catalog.targets.`
      );
    }
    return explicitClient;
  }
  if (webmcp !== undefined) {
    return webmcp.target;
  }
  return resolveSingleSurfaceTarget(
    catalog,
    "typescript",
    undefined,
    "client",
    false
  );
}

function assertBrowserForwardingSubset(
  catalog: CatalogDocument,
  clientTarget: string,
  httpTarget: string
): void {
  const httpCaps = new Set(idsForTarget(catalog.capabilities, httpTarget));
  const httpEvents = new Set(idsForTarget(catalog.events, httpTarget));
  const missingCaps = idsForTarget(catalog.capabilities, clientTarget).filter(
    (id) => !httpCaps.has(id)
  );
  const missingEvents = idsForTarget(catalog.events, clientTarget).filter(
    (id) => !httpEvents.has(id)
  );
  if (missingCaps.length === 0 && missingEvents.length === 0) {
    return;
  }
  const parts: string[] = [];
  if (missingCaps.length > 0) {
    parts.push(`missing capabilities: ${missingCaps.join(", ")}`);
  }
  if (missingEvents.length > 0) {
    parts.push(`missing events: ${missingEvents.join(", ")}`);
  }
  throw new Error(
    `@hebilicious/acidcat-nuxt: browser target "${clientTarget}" cannot forward through HTTP target "${httpTarget}" (${parts.join("; ")}).`
  );
}

export function resolveTargets(
  catalog: CatalogDocument,
  options: TargetResolutionOptions
): ResolvedTargets {
  const http = resolveHttpTarget(catalog, options.http);
  const mcp = resolveMcpTarget(catalog, options.mcp);
  const webmcp = resolveWebMcpTarget(catalog, options.webmcp);
  const clientTarget = resolveClientTarget(catalog, options.client, webmcp);

  if (webmcp !== undefined) {
    if (http === undefined) {
      throw new Error(
        `@hebilicious/acidcat-nuxt: WebMCP target "${webmcp.target}" requires an HTTP target for browser forwarding.`
      );
    }
    if (clientTarget !== webmcp.target) {
      throw new Error(
        `@hebilicious/acidcat-nuxt: client.target "${clientTarget ?? ""}" must match webmcp.target "${webmcp.target}" so browser declarations cover WebMCP.`
      );
    }
  }

  if (clientTarget !== undefined && http !== undefined) {
    assertBrowserForwardingSubset(catalog, clientTarget, http.target);
  }

  return { http, mcp, webmcp, clientTarget };
}
