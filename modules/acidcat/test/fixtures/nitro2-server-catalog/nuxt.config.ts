import { defineNuxtConfig } from "nuxt/config";

export default defineNuxtConfig({
  modules: ["../../../src/module"],
  devtools: { enabled: false },
  acidCat: {
    catalog: "../../../playground/catalog.acidcat.json",
    core: "ts",
    server: "server/acidcat",
    mcp: false,
  },
});
