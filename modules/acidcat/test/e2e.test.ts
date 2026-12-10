import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { HTTP_WS_PING, HTTP_WS_SUBPROTOCOL } from "@acid-cat/spec-ts";
import {
  fetch as nuxtFetch,
  setup,
  url,
  useTestContext,
} from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vite-plus/test";

const playgroundDir = fileURLToPath(new URL("../playground", import.meta.url));

// BOUNDARY: WebSocket message event data may be string or binary.
function decodeMessageData(data: unknown): string {
  return typeof data === "string" ? data : "";
}

async function pingWebSocket(
  wsUrl: string
): Promise<{ readonly protocol: string; readonly reply: string }> {
  const { promise, resolve, reject } = Promise.withResolvers<{
    readonly protocol: string;
    readonly reply: string;
  }>();
  const ws = new WebSocket(wsUrl, HTTP_WS_SUBPROTOCOL);
  ws.addEventListener("open", () => {
    ws.send(HTTP_WS_PING);
  });
  ws.addEventListener("message", (event) => {
    ws.close();
    resolve({ protocol: ws.protocol, reply: decodeMessageData(event.data) });
  });
  ws.addEventListener("error", () => {
    reject(new Error("WebSocket failed to connect."));
  });
  return await promise;
}

describe("@hebilicious/acidcat-nuxt with @acid-cat/core-ts", async () => {
  await setup({
    rootDir: playgroundDir,
    nuxtConfig: {
      devtools: { enabled: false },
      future: { compatibilityVersion: 5 },
      acidCat: {
        http: { websocket: true },
      },
    },
  });

  it("generates target-scoped #acid-cat declarations excluding MCP-only capabilities", () => {
    const buildDir =
      useTestContext().nuxt?.options.buildDir ??
      path.join(playgroundDir, ".nuxt");
    const generated = readFileSync(
      path.join(buildDir, "acid-cat", "catalog.ts"),
      "utf-8"
    );
    expect(generated).toContain("counterRead");
    expect(generated).toContain("counterIncrement");
    expect(generated).toContain("counterChanged");
    expect(generated).not.toContain("counter.mcp-only");
    expect(generated).not.toContain("counterMcpOnly");
  });

  it("SSR auto-runs readOnly capabilities via in-process fetch with cookies and leaves writes and events idle", async () => {
    const response = await nuxtFetch("/", {
      headers: {
        cookie: "session=ssr-token-42",
        origin: "https://external-referrer.example",
      },
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect([
      html.includes('<p data-testid="read-status">value</p>'),
      html.includes('<p data-testid="read-count">7</p>'),
      html.includes('<p data-testid="read-cookie">session=ssr-token-42</p>'),
      html.includes('<p data-testid="increment-status">idle</p>'),
      html.includes('<p data-testid="event-status">idle</p>'),
      html.includes('<p data-testid="webmcp-phase">no-host</p>'),
    ]).toStrictEqual([true, true, true, true, true, true]);
  });

  it("serves plain HTTP GET /events and WebSocket events on /_acidcat/events when websocket is enabled", async () => {
    const listed = await nuxtFetch("/_acidcat/events");
    expect(listed.status).toBe(200);
    await expect(listed.json()).resolves.toStrictEqual([
      { id: "counter.changed" },
    ]);

    const wsUrl = new URL("/_acidcat/events", url("/"));
    wsUrl.protocol = wsUrl.protocol === "https:" ? "wss:" : "ws:";
    const { protocol, reply } = await pingWebSocket(wsUrl.toString());
    expect(protocol).toBe(HTTP_WS_SUBPROTOCOL);
    expect(JSON.parse(reply)).toStrictEqual({ type: "pong" });
  });
});
