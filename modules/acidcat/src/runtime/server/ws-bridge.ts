import type { AcidCatHttpWebSocket, AcidCatServerHttpHandler } from "./define";
import { missingHttpSurfaceResponse } from "./define";

// BOUNDARY: crossws peer context is an untyped runtime bag shared across upgrade/open hooks.
export type CrossWsContext = Record<string, unknown>;

export interface CrossWsUpgradeRequestLike {
  readonly url: string;
  readonly headers: Headers;
  readonly context?: CrossWsContext | undefined;
}

export interface CrossWsPeerLike {
  readonly request: CrossWsUpgradeRequestLike;
  readonly context: CrossWsContext;
  readonly send: (
    data: string | Uint8Array,
    options?: { readonly compress?: boolean }
  ) => void;
  readonly close: (code?: number, reason?: string) => void;
}

export interface CrossWsMessageLike {
  readonly rawData: unknown;
  readonly uint8Array: () => Uint8Array;
}

export interface CrossWsCloseDetailsLike {
  readonly code?: number | undefined;
  readonly reason?: string | undefined;
}

export type CrossWsUpgradeResult = Response | ResponseInit | undefined;

export interface CrossWsHooks {
  readonly upgrade: (
    request: CrossWsUpgradeRequestLike
  ) => CrossWsUpgradeResult;
  readonly open: (peer: CrossWsPeerLike) => void;
  readonly message: (
    peer: CrossWsPeerLike,
    message: CrossWsMessageLike
  ) => void;
  readonly close: (
    peer: CrossWsPeerLike,
    details: CrossWsCloseDetailsLike
  ) => void;
  readonly error: (peer: CrossWsPeerLike) => void;
}

export type RawWsFrameData =
  | string
  | Uint8Array
  | ArrayBuffer
  | readonly Uint8Array[];

interface RawNodeWs {
  readonly send: (data: string) => void;
  readonly close: (code?: number, reason?: string) => void;
  readonly on: ((
    event: "message",
    listener: (raw: RawWsFrameData, isBinary: boolean) => void
  ) => void) &
    ((
      event: "close",
      listener: (
        code: number | undefined,
        reason: RawWsFrameData | undefined
      ) => void
    ) => void) &
    ((event: "error", listener: () => void) => void);
}

interface HookPeerBridge {
  readonly socket: AcidCatHttpWebSocket;
  readonly emitMessage: (data: string | Uint8Array) => void;
  readonly emitClose: (code: number, reason: string) => void;
  readonly emitError: () => void;
}

// BOUNDARY: untyped header dictionary from Node's IncomingMessage / crossws NodeReqProxy.
type UntypedRecord = Record<string, unknown>;

const CROSSWS_HOOKS_SYMBOL = Symbol.for("crossws.hooks");
const UPGRADE_REQUEST_KEY = Symbol.for("acidcat.ws.upgradeRequest");
const decoder = new TextDecoder();

function isObjectRecord(value: unknown): value is UntypedRecord {
  return typeof value === "object" && value !== null;
}

function isRawNodeWs(value: unknown): value is RawNodeWs {
  if (!isObjectRecord(value)) {
    return false;
  }
  // BOUNDARY: inspect internal crossws peer ws instance at the Node runtime boundary.
  const onFn: unknown = Reflect.get(value, "on");
  // BOUNDARY: inspect internal crossws peer ws.send at the Node runtime boundary.
  const sendFn: unknown = Reflect.get(value, "send");
  // BOUNDARY: inspect internal crossws peer ws.close at the Node runtime boundary.
  const closeFn: unknown = Reflect.get(value, "close");
  return (
    typeof onFn === "function" &&
    typeof sendFn === "function" &&
    typeof closeFn === "function"
  );
}

// BOUNDARY: copy untyped Node IncomingMessage headers (string | string[] | undefined) into WHATWG Headers.
function appendRecordHeaders(target: Headers, source: UntypedRecord): void {
  for (const [key, rawValue] of Object.entries(source)) {
    if (typeof rawValue === "string") {
      target.append(key, rawValue);
    } else if (Array.isArray(rawValue)) {
      for (const item of rawValue) {
        if (typeof item === "string") {
          target.append(key, item);
        }
      }
    }
  }
}

// BOUNDARY: normalize Headers or untyped header records from crossws adapters.
function copyHeaders(source: unknown): Headers {
  const headers = new Headers();
  if (source instanceof Headers) {
    for (const [key, value] of source.entries()) {
      headers.append(key, value);
    }
    return headers;
  }
  if (isObjectRecord(source)) {
    appendRecordHeaders(headers, source);
  }
  return headers;
}

// BOUNDARY: access private Node IncomingMessage on crossws@0.3.5 NodeReqProxy.
function rawNodeReqOf(rawRequest: unknown): UntypedRecord | undefined {
  if (!isObjectRecord(rawRequest)) {
    return undefined;
  }
  const candidate: unknown = Reflect.get(rawRequest, "_req");
  return isObjectRecord(candidate) ? candidate : undefined;
}

// BOUNDARY: access mutable headers on crossws@0.3.5 NodeReqProxy._req.
function rawNodeHeadersOf(rawRequest: unknown): UntypedRecord | undefined {
  const nodeReq = rawNodeReqOf(rawRequest);
  if (nodeReq === undefined) {
    return undefined;
  }
  const headers: unknown = Reflect.get(nodeReq, "headers");
  return isObjectRecord(headers) ? headers : undefined;
}

// BOUNDARY: rebuild a WHATWG Request from crossws upgrade request proxies (crossws@0.3.5 NodeReqProxy omits method).
export function rebuildUpgradeRequest(rawRequest: unknown): Request {
  if (rawRequest instanceof Request) {
    return new Request(rawRequest.url, {
      method: rawRequest.method,
      headers: copyHeaders(rawRequest.headers),
    });
  }
  const nodeReq = rawNodeReqOf(rawRequest);
  const rawHeaders: unknown = isObjectRecord(rawRequest)
    ? Reflect.get(rawRequest, "headers")
    : undefined;
  const headers =
    rawHeaders === undefined
      ? copyHeaders(
          nodeReq === undefined ? undefined : Reflect.get(nodeReq, "headers")
        )
      : copyHeaders(rawHeaders);

  const rawMethod: unknown =
    (isObjectRecord(rawRequest)
      ? Reflect.get(rawRequest, "method")
      : undefined) ??
    (nodeReq === undefined ? undefined : Reflect.get(nodeReq, "method"));
  const method =
    typeof rawMethod === "string" && rawMethod.trim() !== ""
      ? rawMethod.trim().toUpperCase()
      : "GET";

  const rawUrl: unknown =
    (isObjectRecord(rawRequest) ? Reflect.get(rawRequest, "url") : undefined) ??
    (nodeReq === undefined ? undefined : Reflect.get(nodeReq, "url"));
  const urlString =
    typeof rawUrl === "string" && rawUrl.trim() !== "" ? rawUrl : "/events";
  const hostHeader = headers.get("host");
  const host =
    hostHeader !== null && hostHeader !== "" ? hostHeader : "localhost";
  const proto = headers.get("x-forwarded-proto") === "https" ? "https" : "http";
  const absoluteUrl = /^https?:\/\//iu.test(urlString)
    ? urlString
    : new URL(urlString, `${proto}://${host}`).toString();

  return new Request(absoluteUrl, { method, headers });
}

function concatUint8Arrays(chunks: readonly Uint8Array[]): Uint8Array {
  let total = 0;
  for (const chunk of chunks) {
    total += chunk.byteLength;
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

// BOUNDARY: convert Node ws frame payloads into Uint8Array.
function toBytes(raw: RawWsFrameData): Uint8Array {
  if (typeof raw === "string") {
    return new TextEncoder().encode(raw);
  }
  if (raw instanceof Uint8Array) {
    return raw;
  }
  if (raw instanceof ArrayBuffer) {
    return new Uint8Array(raw);
  }
  return concatUint8Arrays(raw);
}

// BOUNDARY: preserve ws's isBinary distinction as string (text) vs Uint8Array (binary).
function decodeNodeMessage(
  raw: RawWsFrameData,
  isBinary: boolean
): string | Uint8Array {
  if (isBinary) {
    return toBytes(raw);
  }
  if (typeof raw === "string") {
    return raw;
  }
  return decoder.decode(toBytes(raw));
}

// BOUNDARY: decode ws close reason payloads into string.
function decodeCloseReason(reason: RawWsFrameData | undefined): string {
  if (reason === undefined) {
    return "";
  }
  if (typeof reason === "string") {
    return reason;
  }
  return decoder.decode(toBytes(reason));
}

type WebSocketListenerArgs =
  | readonly ["message", (event: { readonly data: unknown }) => void]
  | readonly [
      "close",
      (event: { readonly code: number; readonly reason: string }) => void,
    ]
  | readonly ["error", () => void];

function wrapRawNodeWs(rawWs: RawNodeWs): AcidCatHttpWebSocket {
  return {
    send(data) {
      rawWs.send(data);
    },
    close(code, reason) {
      rawWs.close(code, reason);
    },
    addEventListener(...args: WebSocketListenerArgs) {
      if (args[0] === "message") {
        const [, onMessage] = args;
        rawWs.on("message", (raw, isBinary) => {
          onMessage({ data: decodeNodeMessage(raw, isBinary) });
        });
      } else if (args[0] === "close") {
        const [, onClose] = args;
        rawWs.on("close", (code, reason) => {
          onClose({
            code: code ?? 1000,
            reason: decodeCloseReason(reason),
          });
        });
      } else {
        const [, onError] = args;
        rawWs.on("error", () => {
          onError();
        });
      }
    },
  };
}

function createHookPeerBridge(peer: CrossWsPeerLike): HookPeerBridge {
  const messageListeners = new Set<
    (event: { readonly data: unknown }) => void
  >();
  const closeListeners = new Set<
    (event: { readonly code: number; readonly reason: string }) => void
  >();
  const errorListeners = new Set<() => void>();

  const socket: AcidCatHttpWebSocket = {
    send(data) {
      peer.send(data);
    },
    close(code, reason) {
      peer.close(code, reason);
    },
    addEventListener(...args: WebSocketListenerArgs) {
      if (args[0] === "message") {
        messageListeners.add(args[1]);
      } else if (args[0] === "close") {
        closeListeners.add(args[1]);
      } else {
        errorListeners.add(args[1]);
      }
    },
  };

  return {
    socket,
    emitMessage(data) {
      for (const listener of messageListeners) {
        listener({ data });
      }
    },
    emitClose(code, reason) {
      for (const listener of closeListeners) {
        listener({ code, reason });
      }
    },
    emitError() {
      for (const listener of errorListeners) {
        listener();
      }
    },
  };
}

// BOUNDARY: read crossws@0.3.5 internal Node ws instance to access the real isBinary flag.
function rawNodeWsFromPeer(peer: CrossWsPeerLike): RawNodeWs | undefined {
  const internal: unknown = Reflect.get(peer, "_internal");
  if (!isObjectRecord(internal)) {
    return undefined;
  }
  const ws: unknown = Reflect.get(internal, "ws");
  return isRawNodeWs(ws) ? ws : undefined;
}

function stashUpgradeRequest(
  rawRequest: CrossWsUpgradeRequestLike,
  request: Request
): void {
  const { context } = rawRequest;
  if (context !== undefined) {
    Reflect.set(context, UPGRADE_REQUEST_KEY, request);
  }
}

// BOUNDARY: read stashed Request from crossws peer context.
function readStashedUpgradeRequest(peer: CrossWsPeerLike): Request {
  const stashed: unknown = Reflect.get(peer.context, UPGRADE_REQUEST_KEY);
  return stashed instanceof Request
    ? stashed
    : rebuildUpgradeRequest(peer.request);
}

// BOUNDARY: crossws@0.4 preserves text frames as string rawData and binary frames as Uint8Array/Buffer.
function frameDataOf(message: CrossWsMessageLike): string | Uint8Array {
  return typeof message.rawData === "string"
    ? message.rawData
    : message.uint8Array();
}

export function createCrossWsHooks(
  getHandler: () => AcidCatServerHttpHandler | undefined,
  options: { readonly nitroVersion: 2 | 3 }
): CrossWsHooks {
  const bridges = new WeakMap<object, HookPeerBridge>();

  return {
    upgrade(rawRequest): CrossWsUpgradeResult {
      const handler = getHandler();
      if (handler === undefined) {
        return missingHttpSurfaceResponse();
      }
      if (
        handler.screenWebSocket === undefined ||
        handler.webSocket === undefined
      ) {
        return new Response(null, {
          status: 426,
          headers: { upgrade: "websocket", "cache-control": "no-store" },
        });
      }
      const request = rebuildUpgradeRequest(rawRequest);
      const screened = handler.screenWebSocket(request);
      if (screened instanceof Response) {
        return screened;
      }

      stashUpgradeRequest(rawRequest, request);

      // crossws@0.3.5 on Node does not set ws's handleProtocols, so ws emits Sec-WebSocket-Protocol from nodeReq.headers.
      if (options.nitroVersion === 2) {
        const nodeHeaders = rawNodeHeadersOf(rawRequest);
        if (nodeHeaders !== undefined) {
          if (screened.subprotocol === undefined) {
            Reflect.deleteProperty(nodeHeaders, "sec-websocket-protocol");
          } else {
            nodeHeaders["sec-websocket-protocol"] = screened.subprotocol;
          }
          return undefined;
        }
      }

      return screened.subprotocol === undefined
        ? undefined
        : { headers: { "sec-websocket-protocol": screened.subprotocol } };
    },
    open(peer) {
      const handler = getHandler();
      if (handler?.webSocket === undefined) {
        peer.close(1011, "HTTP handler unavailable.");
        return;
      }
      const request = readStashedUpgradeRequest(peer);
      // crossws@0.3.5 Node adapter drops ws's isBinary flag; bind directly to the ws socket when present.
      const rawNodeWs =
        options.nitroVersion === 2 ? rawNodeWsFromPeer(peer) : undefined;
      if (rawNodeWs !== undefined) {
        void handler.webSocket(request, wrapRawNodeWs(rawNodeWs)).catch(() => {
          rawNodeWs.close(1011, "Internal error.");
        });
        return;
      }
      const bridge = createHookPeerBridge(peer);
      bridges.set(peer, bridge);
      void handler.webSocket(request, bridge.socket).catch(() => {
        peer.close(1011, "Internal error.");
      });
    },
    message(peer, message) {
      const bridge = bridges.get(peer);
      if (bridge === undefined) {
        return;
      }
      bridge.emitMessage(frameDataOf(message));
    },
    close(peer, details) {
      const bridge = bridges.get(peer);
      if (bridge === undefined) {
        return;
      }
      bridges.delete(peer);
      bridge.emitClose(details.code ?? 1000, details.reason ?? "");
    },
    error(peer) {
      const bridge = bridges.get(peer);
      if (bridge === undefined) {
        return;
      }
      bridges.delete(peer);
      bridge.emitError();
    },
  };
}

// BOUNDARY: attach crossws@0.4 hooks to the incoming Request using the shared Symbol.for("crossws.hooks") protocol.
export function attachCrossWsHooks(
  request: Request,
  hooks: CrossWsHooks
): Response {
  const context: unknown = Reflect.get(request, "context");
  if (isObjectRecord(context)) {
    Reflect.set(context, CROSSWS_HOOKS_SYMBOL, hooks);
  }
  Reflect.set(request, CROSSWS_HOOKS_SYMBOL, hooks);
  return Object.assign(
    new Response("WebSocket upgrade is required.", { status: 426 }),
    { crossws: hooks }
  );
}
