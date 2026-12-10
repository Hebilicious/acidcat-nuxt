import { App, Handles, Http, Session } from "@acid-cat/core-effect";
import { Effect, Exit, Layer, Scope } from "effect";
import { FetchHttpClient } from "effect/http";

import { application, declarations } from "#acid-cat/runtime-effect";
import { defineNuxtPlugin, useRuntimeConfig } from "#app";

import { createForwardedFetch } from "../shared/fetch";

export interface AcidCatEffectContext {
  readonly session: Session.Session;
  readonly handles: ReadonlyMap<string, Handles.Handle>;
  readonly scope: Scope.Closeable;
  readonly ssrForwarding: boolean;
  readonly runPromise: <A, E>(
    effect: Effect.Effect<A, E>,
    options?: { readonly signal?: AbortSignal | undefined }
  ) => Promise<A>;
  readonly dispose: () => Promise<void>;
}

export default defineNuxtPlugin({
  name: "acid-cat:core-effect",
  async setup(nuxtApp) {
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
    const httpLayer = Layer.provide(
      FetchHttpClient.layer,
      Layer.succeed(FetchHttpClient.Fetch, forwarded.fetch)
    );
    const clientOptions: Http.ClientOptions =
      import.meta.client && config.httpWebsocket
        ? { layer: httpLayer, events: "websocket" }
        : { layer: httpLayer };
    const client = Http.client(forwarded.baseUrl, clientOptions);
    const app = App.forwardRest(
      App.make({
        ...application,
        capabilities: [],
        events: [],
      }),
      declarations,
      Effect.succeed(client)
    );

    const scope = Effect.runSync(Scope.make());
    const session = await Effect.runPromise(
      Session.make(app, { target: clientTarget }).pipe(Scope.provide(scope))
    );
    const handles = await Effect.runPromise(
      Handles.make(app, session).pipe(Scope.provide(scope))
    );

    let disposed = false;
    const dispose = async () => {
      if (disposed) {
        return;
      }
      disposed = true;
      await Effect.runPromise(Scope.close(scope, Exit.void));
    };

    if (import.meta.server) {
      const cleanup = () => {
        void dispose();
      };
      nuxtApp.hook("app:rendered", cleanup);
      nuxtApp.hook("app:error", cleanup);
    }

    const context: AcidCatEffectContext = {
      session,
      handles,
      scope,
      ssrForwarding: config.ssrForwarding,
      runPromise: async (effect, options) =>
        await Effect.runPromise(effect, options),
      dispose,
    };

    return {
      provide: {
        acidCatEffect: context,
      },
    };
  },
});
