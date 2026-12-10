import {
  defineApp,
  defineCapability,
  defineEvent,
  httpHandler,
  ok,
} from "@acid-cat/core-ts";

import {
  application,
  counterChanged,
  counterIncrement,
  counterRead,
} from "#acid-cat";

import {
  defineAcidCatServer,
  getAcidCatEvent,
} from "../../../../src/runtime/server/define.ts";

interface RequestContext {
  readonly cookie: string;
  readonly hasEvent: boolean;
}

const app = defineApp<RequestContext>({
  title: application.title,
  description: application.description,
  targets: {
    api: { surfaces: ["http"] },
    app: { surfaces: ["typescript", "webmcp"] },
  },
  capabilities: [
    defineCapability({
      ...counterRead,
      audience: ["api", "app"],
      run: (_input, call) =>
        ok({
          count: call.context.hasEvent ? 42 : 0,
          cookie: call.context.cookie,
        }),
    }),
    defineCapability({
      ...counterIncrement,
      audience: ["api", "app"],
      run: (input) => ok({ count: 42 + (input.by ?? 1) }),
    }),
  ],
  events: [
    defineEvent({
      ...counterChanged,
      audience: ["api", "app"],
      async *subscribe() {
        // No-op stream for fixture completeness.
      },
    }),
  ],
});

export default defineAcidCatServer({
  http: (settings) =>
    httpHandler(app, {
      ...settings,
      createContext: (request) => {
        const event = getAcidCatEvent(request);
        return {
          cookie: request.headers.get("cookie") ?? "",
          hasEvent: event !== undefined && event.req === request,
        };
      },
    }),
});
