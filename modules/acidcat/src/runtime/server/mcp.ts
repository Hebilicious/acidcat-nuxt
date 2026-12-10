import { defineHandler } from "nuxt/server";

import { getAcidCatMcp } from "#acid-cat/server";

import { serveMcpRequest } from "./define";

export default defineHandler(
  async (event) => await serveMcpRequest(getAcidCatMcp(event), event.req, event)
);
