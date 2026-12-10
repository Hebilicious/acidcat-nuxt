import { fileURLToPath } from "node:url";

import { fetch as nuxtFetch, setup } from "@nuxt/test-utils/e2e";
import { describe, expect, it } from "vite-plus/test";

const fixtureDir = fileURLToPath(
  new URL("fixtures/nitro2-server-catalog", import.meta.url)
);

describe("@hebilicious/acidcat-nuxt on Nuxt 4 / Nitro v2", async () => {
  await setup({
    rootDir: fixtureDir,
  });

  it("bundles #acid-cat imported from server/acidcat.ts and exposes RequestEvent via getAcidCatEvent", async () => {
    const response = await nuxtFetch("/_acidcat/capabilities/counter.read", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: "session=nitro2-token",
      },
      body: "{}",
    });
    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toStrictEqual({
      ok: true,
      value: {
        count: 42,
        cookie: "session=nitro2-token",
      },
    });
  });

  it("renders SSR pages backed by server/acidcat.ts importing #acid-cat", async () => {
    const response = await nuxtFetch("/", {
      headers: {
        cookie: "session=ssr-nitro2",
      },
    });
    expect(response.status).toBe(200);
    const html = await response.text();
    expect([
      html.includes('<p data-testid="read-status">value</p>'),
      html.includes('<p data-testid="read-count">42</p>'),
      html.includes('<p data-testid="read-cookie">session=ssr-nitro2</p>'),
    ]).toStrictEqual([true, true, true]);
  });
});
