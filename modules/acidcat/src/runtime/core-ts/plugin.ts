import {
  createSession,
  defineApp,
  forwardRest,
  httpClient,
} from "@acid-cat/core-ts";
import type { HttpClientOptions, Session } from "@acid-cat/core-ts";

import { application, declarations } from "#acid-cat/runtime-ts";
import { defineNuxtPlugin, useRuntimeConfig } from "#app";

import { createForwardedFetch } from "../shared/fetch";

export interface AcidCatTsContext {
  readonly session: Session;
  readonly ssrForwarding: boolean;
}

export default defineNuxtPlugin({
  name: "acid-cat:core-ts",
  setup(nuxtApp) {
    const config = useRuntimeConfig().public.acidCat;
    const httpBase = config?.httpBase;
    const clientTarget = config?.clientTarget;
    if (
      httpBase === undefined ||
      httpBase === null ||
      clientTarget === undefined ||
      clientTarget === null
    ) {
      return {};
    }

    const forwarded = createForwardedFetch(httpBase);
    const clientOptions: HttpClientOptions =
      import.meta.client && config.httpWebsocket
        ? { fetch: forwarded.fetch, events: "websocket" }
        : { fetch: forwarded.fetch };
    const client = httpClient(forwarded.baseUrl, clientOptions);
    const app = forwardRest(
      defineApp({
        ...application,
        capabilities: [],
        events: [],
      }),
      declarations,
      () => client
    );
    const session = createSession(app, {
      target: clientTarget,
      context: {},
    });

    if (import.meta.server) {
      const cleanup = () => {
        void session.dispose();
      };
      nuxtApp.hook("app:rendered", cleanup);
      nuxtApp.hook("app:error", cleanup);
    }

    const context: AcidCatTsContext = {
      session,
      ssrForwarding: config.ssrForwarding,
    };

    return {
      provide: {
        acidCat: context,
      },
    };
  },
});
