import {
  defineApp,
  defineCapability,
  defineEvent,
  fail,
  httpHandler,
  mcpHandler,
  ok,
} from "@acid-cat/core-ts";
import { defineAcidCatServer } from "@hebilicious/acidcat-nuxt/server";
import { z } from "zod";

interface RequestContext {
  readonly cookie: string;
}

const state = { count: 7 };
const stateListeners = new Set<(value: { readonly count: number }) => void>();
const eventListeners = new Set<(value: { readonly count: number }) => void>();

async function waitForNext(
  register: (resolve: () => void) => void
): Promise<void> {
  // oxlint-disable-next-line promise/avoid-new -- bridges event listener wakeup into async generator
  await new Promise<void>((resolve) => {
    register(resolve);
  });
}

const setCount = (next: number) => {
  state.count = next;
  const snapshot = { count: state.count };
  for (const listener of stateListeners) {
    listener(snapshot);
  }
  for (const listener of eventListeners) {
    listener(snapshot);
  }
};

const CountSchema = z.object({ count: z.number().int() });
const ReadSchema = z.object({ count: z.number().int(), cookie: z.string() });
const IncrementInput = z.object({ by: z.number().int().min(1).optional() });
const LimitReached = z.object({ max: z.number().int() });

const app = defineApp<RequestContext>({
  title: "Nuxt playground",
  description:
    "A small counter application served through @hebilicious/acidcat-nuxt.",
  targets: {
    api: { surfaces: ["http"] },
    app: { surfaces: ["typescript", "webmcp"] },
    mcp: { surfaces: ["mcp"] },
  },
  capabilities: [
    defineCapability({
      id: "counter.read",
      description: "Read the current counter value.",
      audience: ["api", "app", "mcp"],
      readOnly: true,
      output: ReadSchema,
      state: {
        schema: CountSchema,
        source: () => ({
          getSnapshot: () => ({ count: state.count }),
          subscribe(listener) {
            stateListeners.add(listener);
            return {
              unsubscribe: () => {
                stateListeners.delete(listener);
              },
            };
          },
        }),
      },
      run: (_input, call) =>
        ok({ count: state.count, cookie: call.context.cookie }),
    }),
    defineCapability({
      id: "counter.increment",
      description: "Add one to the counter.",
      audience: ["api", "app", "mcp"],
      input: IncrementInput,
      output: CountSchema,
      failures: { LimitReached },
      run: (input) => {
        const next = state.count + (input.by ?? 1);
        if (next > 100) {
          return fail({ _tag: "LimitReached", max: 100 });
        }
        setCount(next);
        return ok({ count: state.count });
      },
    }),
    defineCapability({
      id: "counter.mcp-only",
      description:
        "Perform an administrative action exposed only to MCP clients.",
      audience: ["mcp"],
      output: z.object({ ok: z.boolean() }),
      run: () => ok({ ok: true }),
    }),
  ],
  events: [
    defineEvent({
      id: "counter.changed",
      description: "Emitted when the counter changes.",
      audience: ["api", "app"],
      payload: CountSchema,
      async *subscribe(_input, call) {
        const queue: { readonly count: number }[] = [];
        let wake: (() => void) | undefined;
        const onChange = (value: { readonly count: number }) => {
          queue.push(value);
          wake?.();
          wake = undefined;
        };
        const onAbort = () => {
          wake?.();
          wake = undefined;
        };
        const registerWake = (resolve: () => void) => {
          wake = resolve;
        };
        eventListeners.add(onChange);
        call.signal.addEventListener("abort", onAbort, { once: true });
        try {
          while (!call.signal.aborted) {
            const next = queue.shift();
            if (next !== undefined) {
              yield { data: next, cursor: String(next.count) };
              continue;
            }
            // oxlint-disable-next-line eslint/no-await-in-loop -- async generator pulls sequentially from the event queue
            await waitForNext(registerWake);
          }
        } finally {
          eventListeners.delete(onChange);
          call.signal.removeEventListener("abort", onAbort);
        }
      },
    }),
  ],
});

const createContext = (request: Request): RequestContext => ({
  cookie: request.headers.get("cookie") ?? "",
});

export default defineAcidCatServer({
  http: (settings) => httpHandler(app, { ...settings, createContext }),
  mcp: (settings) =>
    mcpHandler(app, {
      ...settings,
      name: "nuxt-playground",
      version: "0.1.0",
      createContext,
    }),
});
