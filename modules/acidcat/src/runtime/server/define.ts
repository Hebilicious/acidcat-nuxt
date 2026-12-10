import type { AllowedOrigins } from "@acid-cat/spec-ts";
import type { RequestEvent } from "nuxt/server";

const requestEvents = new WeakMap<Request, RequestEvent>();

/**
 * Returns the Nuxt `RequestEvent` for an in-flight AcidCat HTTP or MCP request,
 * or `undefined` outside a server request. Use this inside `createContext(request)`
 * to access runtime bindings such as Cloudflare Workers `event.context.cloudflare?.env`
 * or `useRuntimeConfig(event)`.
 */
export function getAcidCatEvent(request: Request): RequestEvent | undefined {
  return requestEvents.get(request);
}

export interface AcidCatHttpFactorySettings {
  readonly base: string;
  readonly target: string;
  readonly serveCatalog: boolean;
  readonly allowedOrigins: AllowedOrigins;
  readonly closing: AbortSignal;
}

export interface AcidCatMcpFactorySettings {
  readonly path: `/${string}`;
  readonly target: string;
  readonly allowedOrigins: AllowedOrigins;
  readonly closing: AbortSignal;
}

export type AcidCatWebHandler = (request: Request) => Promise<Response>;

export type AcidCatWebSocketListener = ((
  type: "message",
  listener: (event: { readonly data: unknown }) => void
) => void) &
  ((
    type: "close",
    listener: (event: {
      readonly code: number;
      readonly reason: string;
    }) => void
  ) => void) &
  ((type: "error", listener: () => void) => void);

export interface AcidCatHttpWebSocket {
  readonly send: (data: string) => void;
  readonly close: (code?: number, reason?: string) => void;
  readonly addEventListener: AcidCatWebSocketListener;
}

export interface AcidCatHttpWebSocketUpgrade {
  readonly subprotocol?: string | undefined;
  readonly maximumBytes: number;
}

export interface AcidCatServerHttpHandler extends AcidCatWebHandler {
  readonly screenWebSocket?:
    | ((request: Request) => Response | AcidCatHttpWebSocketUpgrade)
    | undefined;
  readonly webSocket?:
    | ((request: Request, socket: AcidCatHttpWebSocket) => Promise<void>)
    | undefined;
}

export interface AcidCatServerMcpHandler extends AcidCatWebHandler {
  readonly close?: (() => Promise<void>) | undefined;
  readonly dispose?: (() => Promise<void>) | undefined;
  readonly [Symbol.asyncDispose]?: (() => Promise<void>) | undefined;
}

export interface AcidCatServerDefinition {
  readonly http?:
    | ((settings: AcidCatHttpFactorySettings) => AcidCatServerHttpHandler)
    | undefined;
  readonly mcp?:
    | ((settings: AcidCatMcpFactorySettings) => AcidCatServerMcpHandler)
    | undefined;
}

export function defineAcidCatServer(
  definition: AcidCatServerDefinition
): AcidCatServerDefinition {
  return definition;
}

export type ConfiguredAllowedOrigins = readonly string[] | "same-origin";

export type RuntimeAllowedOriginsOverride =
  | string
  | readonly string[]
  | undefined;

// BOUNDARY: Nuxt runtimeConfig env override may be a comma-separated string or string list.
function parseOriginList(
  override: RuntimeAllowedOriginsOverride
): readonly string[] | undefined {
  if (override === undefined) {
    return undefined;
  }
  if (typeof override === "string") {
    const items = override
      .split(",")
      .map((item) => item.trim())
      .filter((item) => item !== "");
    return items.length > 0 ? items : undefined;
  }
  const items = override
    .map((item) => item.trim())
    .filter((item) => item !== "");
  return items.length > 0 ? items : undefined;
}

export function resolveAllowedOrigins(
  configured: ConfiguredAllowedOrigins,
  runtimeOverride?: RuntimeAllowedOriginsOverride
): AllowedOrigins {
  const overrideList = parseOriginList(runtimeOverride);
  if (overrideList !== undefined) {
    const allowSameOrigin = overrideList.includes("same-origin");
    const exact = new Set(
      overrideList.filter((item) => item !== "same-origin")
    );
    return (origin, request) =>
      exact.has(origin) || (allowSameOrigin && isSameOrigin(origin, request));
  }
  if (configured === "same-origin") {
    return (origin, request) => isSameOrigin(origin, request);
  }
  const exact = new Set(configured);
  return (origin) => exact.has(origin);
}

function isSameOrigin(origin: string, request: Request): boolean {
  try {
    return new URL(request.url).origin === origin;
  } catch {
    return false;
  }
}

export function missingHttpSurfaceResponse(): Response {
  return Response.json(
    {
      kind: "unknown-capability",
      message: "The AcidCat HTTP surface is not configured.",
    },
    {
      status: 404,
      headers: { "cache-control": "no-store" },
    }
  );
}

export async function serveHttpRequest(
  handler: AcidCatServerHttpHandler | undefined,
  request: Request,
  event?: RequestEvent
): Promise<Response> {
  if (handler === undefined) {
    return missingHttpSurfaceResponse();
  }
  if (event !== undefined) {
    requestEvents.set(request, event);
  }
  try {
    return await handler(request);
  } finally {
    if (event !== undefined) {
      requestEvents.delete(request);
    }
  }
}

export async function serveMcpRequest(
  handler: AcidCatServerMcpHandler | undefined,
  request: Request,
  event?: RequestEvent
): Promise<Response> {
  if (handler === undefined) {
    return new Response("Not Found", {
      status: 404,
      headers: { "cache-control": "no-store" },
    });
  }
  if (event !== undefined) {
    requestEvents.set(request, event);
  }
  try {
    return await handler(request);
  } finally {
    if (event !== undefined) {
      requestEvents.delete(request);
    }
  }
}

export async function disposeMcpHandler(
  handler: AcidCatServerMcpHandler | undefined
): Promise<void> {
  if (handler === undefined) {
    return;
  }
  const asyncDispose = handler[Symbol.asyncDispose];
  if (asyncDispose !== undefined) {
    await asyncDispose.call(handler);
    return;
  }
  if (handler.close !== undefined) {
    await handler.close();
    return;
  }
  if (handler.dispose !== undefined) {
    await handler.dispose();
  }
}
