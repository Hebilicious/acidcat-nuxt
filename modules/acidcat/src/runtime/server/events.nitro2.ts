import { defineEventHandler, toWebRequest } from "h3";
import type { H3Event } from "h3";

import { getAcidCatHttp } from "#acid-cat/server";

import { serveHttpRequest } from "./define";
import { createCrossWsHooks } from "./ws-bridge";

export default defineEventHandler({
  handler: async (event: H3Event) =>
    await serveHttpRequest(getAcidCatHttp(), toWebRequest(event)),
  websocket: createCrossWsHooks(getAcidCatHttp, { nitroVersion: 2 }),
});
