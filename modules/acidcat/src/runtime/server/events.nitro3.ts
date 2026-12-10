import { defineHandler } from "nuxt/server";

import { getAcidCatHttp } from "#acid-cat/server";

import { serveHttpRequest } from "./define";
import { attachCrossWsHooks, createCrossWsHooks } from "./ws-bridge";

const hooks = createCrossWsHooks(getAcidCatHttp, { nitroVersion: 3 });

export default defineHandler(async (event) => {
  if (event.req.headers.get("upgrade")?.toLowerCase() === "websocket") {
    return attachCrossWsHooks(event.req, hooks);
  }
  return await serveHttpRequest(getAcidCatHttp(event), event.req, event);
});
