import { defineHandler } from "nuxt/server";

import { getAcidCatHttp } from "#acid-cat/server";

import { serveHttpRequest } from "./define";

export default defineHandler(
  async (event) =>
    await serveHttpRequest(getAcidCatHttp(event), event.req, event)
);
