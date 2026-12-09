import type { AllowedOrigins } from "@acid-cat/spec-ts";
import { describe, expect, it } from "vite-plus/test";

import {
  joinBasePath,
  normalizeRoutePath,
  resolveTargets,
  validateCatalogText,
} from "../src/catalog-config.ts";
import { resolveAllowedOrigins } from "../src/runtime/server/define.ts";
import { createActivityHost } from "../src/runtime/shared/webmcp-host.ts";
import type {
  ActivityModelContextTool,
  WebMcpActivity,
} from "../src/runtime/shared/webmcp-host.ts";

const sampleCatalog = {
  acidcat: "0.1" as const,
  title: "Sample",
  targets: {
    api: { surfaces: ["http"] },
    app: { surfaces: ["typescript", "webmcp"] },
    mcp: { surfaces: ["mcp"] },
  },
  capabilities: {
    "demo.read": {
      description: "Read the current value.",
      audience: ["api", "app", "mcp"],
      readOnly: true,
    },
    "demo.admin": {
      description: "Run an MCP-only administrative capability.",
      audience: ["mcp"],
    },
  },
  events: {
    "demo.changed": {
      description: "Emit when the value changes.",
      audience: ["api", "app"],
    },
  },
};

// BOUNDARY: AllowedOrigins is either a string list or a predicate function.
function checkAllowedOrigin(
  allowed: AllowedOrigins,
  origin: string,
  request: Request
): boolean {
  if (typeof allowed === "function") {
    return allowed(origin, request);
  }
  return allowed.includes(origin);
}

describe(validateCatalogText, () => {
  it("accepts a valid catalog document", () => {
    const { catalog } = validateCatalogText(
      JSON.stringify(sampleCatalog),
      "sample.acidcat.json"
    );
    expect(catalog.title).toBe("Sample");
  });

  it("rejects invalid JSON", () => {
    expect(() =>
      validateCatalogText("{ not json", "broken.acidcat.json")
    ).toThrow(/not valid JSON/u);
  });

  it("rejects an invalid AcidCat catalog", () => {
    expect(() =>
      validateCatalogText(
        JSON.stringify({ acidcat: "0.1", title: "Bad" }),
        "bad.acidcat.json"
      )
    ).toThrow(/invalid catalog/u);
  });
});

describe(resolveTargets, () => {
  it("derives http, mcp, webmcp, and clientTarget unambiguously from surfaces", () => {
    const resolved = resolveTargets(sampleCatalog, {});
    expect(resolved).toStrictEqual({
      http: {
        target: "api",
        base: "/_acidcat",
        serveCatalog: true,
        websocket: false,
      },
      mcp: { target: "mcp", path: "/mcp" },
      webmcp: { target: "app" },
      clientTarget: "app",
    });
  });

  it("enables http.websocket only when opted in", () => {
    const enabled = resolveTargets(sampleCatalog, {
      http: { websocket: true },
    });
    expect(enabled.http?.websocket).toBeTruthy();
  });

  it("rejects ambiguous targets when multiple match a surface", () => {
    const multiHttp = {
      ...sampleCatalog,
      targets: {
        ...sampleCatalog.targets,
        api2: { surfaces: ["http"] },
      },
    };
    expect(() => resolveTargets(multiHttp, {})).toThrow(
      /multiple targets declare the "http" surface/u
    );
  });

  it("rejects a configured target that does not list the surface", () => {
    expect(() =>
      resolveTargets(sampleCatalog, { http: { target: "mcp" } })
    ).toThrow(/does not declare the "http" surface/u);
  });

  it("rejects a client target that has a capability missing from the http target", () => {
    const mismatched = {
      ...sampleCatalog,
      capabilities: {
        ...sampleCatalog.capabilities,
        "demo.app-only": {
          description: "Available only to app.",
          audience: ["app"],
        },
      },
    };
    expect(() => resolveTargets(mismatched, {})).toThrow(
      /missing capabilities: demo\.app-only/u
    );
  });

  it("rejects webmcp when http is disabled", () => {
    expect(() =>
      resolveTargets(sampleCatalog, { http: false, webmcp: { target: "app" } })
    ).toThrow(/requires an HTTP target/u);
  });

  it("allows disabling http, mcp, and webmcp independently", () => {
    const resolved = resolveTargets(sampleCatalog, {
      mcp: false,
      webmcp: false,
    });
    expect(resolved.http?.target).toBe("api");
    expect(resolved.mcp).toBeUndefined();
    expect(resolved.webmcp).toBeUndefined();
    expect(resolved.clientTarget).toBe("app");
  });

  it("allows disabling client codegen when webmcp is off, and rejects client: false with webmcp", () => {
    const serverOnly = resolveTargets(sampleCatalog, {
      webmcp: false,
      client: false,
    });
    expect(serverOnly.clientTarget).toBeUndefined();
    expect(() => resolveTargets(sampleCatalog, { client: false })).toThrow(
      /cannot disable acidCat\.client while WebMCP is enabled/u
    );
  });
});

describe("path helpers", () => {
  it("joins app baseURL and route base cleanly", () => {
    expect(normalizeRoutePath("_acidcat/")).toBe("/_acidcat");
    expect(joinBasePath("/", "/_acidcat")).toBe("/_acidcat");
    expect(joinBasePath("/sub/", "/_acidcat")).toBe("/sub/_acidcat");
    expect(joinBasePath("/sub", "/mcp/")).toBe("/sub/mcp");
  });
});

describe(resolveAllowedOrigins, () => {
  const req = new Request(
    "http://127.0.0.1:3000/_acidcat/capabilities/demo.read",
    { method: "POST" }
  );

  it("allows same-origin by default and rejects cross-origin", () => {
    const allowed = resolveAllowedOrigins("same-origin");
    expect(
      checkAllowedOrigin(allowed, "http://127.0.0.1:3000", req)
    ).toBeTruthy();
    expect(
      checkAllowedOrigin(allowed, "https://evil.example", req)
    ).toBeFalsy();
  });

  it("applies runtime comma-separated overrides including same-origin", () => {
    const allowed = resolveAllowedOrigins(
      [],
      "https://allowed.example, same-origin"
    );
    expect(
      checkAllowedOrigin(allowed, "https://allowed.example", req)
    ).toBeTruthy();
    expect(
      checkAllowedOrigin(allowed, "http://127.0.0.1:3000", req)
    ).toBeTruthy();
    expect(
      checkAllowedOrigin(allowed, "https://evil.example", req)
    ).toBeFalsy();
  });
});

describe(createActivityHost, () => {
  it("tracks running, completed, and user-aborted tool calls", async () => {
    const registered = new Map<string, ActivityModelContextTool>();
    let snapshots: readonly WebMcpActivity[] = [];
    const proxy = createActivityHost(
      {
        registerTool(tool) {
          registered.set(tool.name, tool);
        },
      },
      (next) => {
        snapshots = next;
      }
    );

    const controller = new AbortController();
    proxy.host.registerTool(
      {
        name: "demo.ok",
        description: "Succeeds.",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        execute: async () => await Promise.resolve({ ok: true, value: 1 }),
      },
      { signal: controller.signal }
    );

    proxy.host.registerTool(
      {
        name: "demo.hang",
        description: "Waits until aborted.",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        execute: async (_input, options) => {
          const { promise, reject } = Promise.withResolvers<unknown>();
          options?.signal?.addEventListener(
            "abort",
            () => {
              reject(new Error("aborted"));
            },
            { once: true }
          );
          return await promise;
        },
      },
      { signal: controller.signal }
    );

    const okTool = registered.get("demo.ok");
    await okTool?.execute({});
    const afterOk = snapshots.map((item) => item.status);

    const hangTool = registered.get("demo.hang");
    const pending = hangTool?.execute({});
    const whileRunning = snapshots.map((item) => item.status);
    proxy.stop(snapshots[1]?.id);
    await expect(pending).rejects.toThrow("aborted");

    expect({
      afterOk,
      whileRunning,
      afterAbort: snapshots.map((item) => item.status),
    }).toStrictEqual({
      afterOk: ["completed"],
      whileRunning: ["completed", "running"],
      afterAbort: ["completed", "aborted"],
    });
  });
});
