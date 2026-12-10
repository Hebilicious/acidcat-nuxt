export type WebMcpActivityStatus =
  | "running"
  | "completed"
  | "failed"
  | "aborted";

export interface WebMcpActivity {
  readonly id: string;
  readonly tool: string;
  readonly status: WebMcpActivityStatus;
  readonly startedAt: number;
  readonly endedAt?: number | undefined;
}

export interface ActivityModelContextTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: object;
  readonly outputSchema?: object | undefined;
  readonly annotations?: unknown;
  // BOUNDARY: WebMCP modelContext tool execute receives untyped JSON input and returns a tool outcome.
  readonly execute: (
    input: unknown,
    options?: { readonly signal?: AbortSignal }
  ) => Promise<unknown>;
}

export interface ActivityModelContext<
  T extends ActivityModelContextTool = ActivityModelContextTool,
> {
  // BOUNDARY: WebMCP host registerTool return value is browser-defined and opaque to AcidCat.
  readonly registerTool: (
    tool: T,
    options: { readonly signal: AbortSignal }
  ) => unknown;
}

export interface ActivityHostProxy<
  T extends ActivityModelContextTool = ActivityModelContextTool,
> {
  readonly host: ActivityModelContext<T>;
  readonly activities: () => readonly WebMcpActivity[];
  readonly stop: (id?: string) => void;
}

const MAX_ACTIVITIES = 50;

// BOUNDARY: inspect WebMCP tool return value to detect AcidCat call/domain failures.
function isFailureOutcome(outcome: unknown): boolean {
  if (typeof outcome !== "object" || outcome === null) {
    return false;
  }
  if ("kind" in outcome && typeof outcome.kind === "string") {
    return true;
  }
  return "ok" in outcome && outcome.ok === false;
}

// BOUNDARY: map an untyped WebMCP tool outcome and abort state to an activity status.
function resolveOutcomeStatus(
  aborted: boolean,
  outcome: unknown
): WebMcpActivityStatus {
  if (aborted) {
    return "aborted";
  }
  return isFailureOutcome(outcome) ? "failed" : "completed";
}

export function createActivityHost<T extends ActivityModelContextTool>(
  inner: ActivityModelContext<T>,
  onChange: (activities: readonly WebMcpActivity[]) => void
): ActivityHostProxy<T> {
  let nextId = 0;
  let records: WebMcpActivity[] = [];
  const controllers = new Map<string, AbortController>();

  const notify = () => {
    onChange([...records]);
  };

  const update = (id: string, patch: Partial<WebMcpActivity>) => {
    records = records.map((entry) =>
      entry.id === id ? { ...entry, ...patch } : entry
    );
    notify();
  };

  const host: ActivityModelContext<T> = {
    registerTool(tool, registerOptions) {
      const wrapped: T = {
        ...tool,
        async execute(input, callOptions) {
          nextId += 1;
          const id = String(nextId);
          const controller = new AbortController();
          controllers.set(id, controller);
          const entry: WebMcpActivity = {
            id,
            tool: tool.name,
            status: "running",
            startedAt: Date.now(),
          };
          records = [...records.slice(-(MAX_ACTIVITIES - 1)), entry];
          notify();

          const signal =
            callOptions?.signal === undefined
              ? controller.signal
              : AbortSignal.any([controller.signal, callOptions.signal]);

          try {
            const outcome = await tool.execute(input, { signal });
            controllers.delete(id);
            const aborted =
              controller.signal.aborted ||
              callOptions?.signal?.aborted === true;
            update(id, {
              status: resolveOutcomeStatus(aborted, outcome),
              endedAt: Date.now(),
            });
            return outcome;
          } catch (error) {
            controllers.delete(id);
            const aborted =
              controller.signal.aborted ||
              callOptions?.signal?.aborted === true;
            update(id, {
              status: aborted ? "aborted" : "failed",
              endedAt: Date.now(),
            });
            throw error;
          }
        },
      };
      return inner.registerTool(wrapped, registerOptions);
    },
  };

  const stop = (id?: string) => {
    if (id !== undefined) {
      controllers
        .get(id)
        ?.abort(
          new DOMException(
            "The tool call was stopped by the user.",
            "AbortError"
          )
        );
      return;
    }
    for (const controller of controllers.values()) {
      controller.abort(
        new DOMException("The tool call was stopped by the user.", "AbortError")
      );
    }
  };

  return {
    host,
    activities: () => [...records],
    stop,
  };
}
