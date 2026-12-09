import { callFailure } from "@acid-cat/core-ts";
import type {
  EmptyInput,
  FailureOf,
  ForwardedCapability,
  Occurrence,
  Session,
  SessionCapability,
  SessionEvent,
  StandardSchemaV1,
} from "@acid-cat/core-ts";
import { isCallFailure } from "@acid-cat/spec-ts";
import type { Outcome } from "@acid-cat/spec-ts";
import { toValue } from "vue";
import type { MaybeRefOrGetter } from "vue";

import { useNuxtApp } from "#app";

import {
  createCapabilityComposable,
  createEventComposable,
  isPromiseLike,
  isReadOnlyCapability,
  useSharedWebMcp,
} from "../../shared/composables";
import type {
  UseCapabilityOptions,
  UseCapabilityReturn,
  UseEventOptions,
  UseEventReturn,
  WebMcpController,
} from "../../shared/types";
import type { AcidCatTsContext } from "../plugin";

type EmptyFailures = Record<string, never>;

function requireTsContext(): AcidCatTsContext {
  const nuxtApp = useNuxtApp();
  const context = nuxtApp.$acidCat;
  if (context === undefined) {
    throw new Error(
      "@hebilicious/acidcat-nuxt: no AcidCat core-ts session is available (configure acidCat.http in nuxt.config.ts)."
    );
  }
  return context;
}

export function useAcidCatSession(): Session {
  return requireTsContext().session;
}

export function useWebMcp(): WebMcpController {
  return useSharedWebMcp();
}

function finalizeOutputValidation(
  validated: StandardSchemaV1.Result<unknown>
): Outcome<unknown, unknown> {
  if ("issues" in validated && validated.issues !== undefined) {
    const detail = validated.issues.map((issue) => issue.message).join("; ");
    return callFailure(
      "internal",
      `The response did not match the output schema: ${detail}`
    );
  }
  return { ok: true, value: validated.value };
}

// BOUNDARY: validate a decoded Standard Schema failure value and attach its _tag.
function finalizeFailureValidation(
  tag: string,
  validated: StandardSchemaV1.Result<unknown>
): Outcome<unknown, unknown> {
  if ("issues" in validated && validated.issues !== undefined) {
    const detail = validated.issues.map((issue) => issue.message).join("; ");
    return callFailure(
      "internal",
      `The failure "${tag}" did not match its schema: ${detail}`
    );
  }
  const fields =
    typeof validated.value === "object" && validated.value !== null
      ? validated.value
      : {};
  return { ok: false, error: { _tag: tag, ...fields } };
}

function isTaggedFailureWire(
  value: unknown
): value is { readonly _tag: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    "_tag" in value &&
    typeof value._tag === "string"
  );
}

function decodeWireOutcome<
  Input = EmptyInput,
  Value = null,
  Failures = EmptyFailures,
  State = never,
>(
  declaration: SessionCapability<unknown, Input, Value, Failures, State>,
  wire: Outcome<unknown, unknown>
):
  | Outcome<Value, FailureOf<Failures>>
  | Promise<Outcome<Value, FailureOf<Failures>>>;
function decodeWireOutcome(
  declaration: ForwardedCapability,
  wire: Outcome<unknown, unknown>
): Outcome<unknown, unknown> | Promise<Outcome<unknown, unknown>> {
  if (isCallFailure(wire)) {
    return wire;
  }
  if (wire.ok) {
    if (declaration.output === undefined) {
      return wire.value === null
        ? { ok: true, value: null }
        : callFailure(
            "internal",
            "Expected null output for a capability without an output schema."
          );
    }
    const validated = declaration.output["~standard"].validate(wire.value);
    if (isPromiseLike(validated)) {
      return Promise.resolve(validated).then(finalizeOutputValidation);
    }
    return finalizeOutputValidation(validated);
  }
  if (!isTaggedFailureWire(wire.error)) {
    return callFailure("internal", "The failure payload has no _tag.");
  }
  const tag = wire.error._tag;
  const schema: StandardSchemaV1 | undefined = declaration.failures?.[tag];
  if (schema === undefined) {
    return callFailure("internal", `Unknown failure tag "${tag}".`);
  }
  const validated = schema["~standard"].validate(wire.error);
  if (isPromiseLike(validated)) {
    return Promise.resolve(validated).then((resolved) =>
      finalizeFailureValidation(tag, resolved)
    );
  }
  return finalizeFailureValidation(tag, validated);
}

export function useCapability<
  Input = EmptyInput,
  Value = null,
  Failures = EmptyFailures,
  State = never,
>(
  declaration: SessionCapability<unknown, Input, Value, Failures, State>,
  input?: MaybeRefOrGetter<Input>,
  options: UseCapabilityOptions = {}
): UseCapabilityReturn<Input, Value, FailureOf<Failures>, State> {
  const { session, ssrForwarding } = requireTsContext();
  const handle = session.handle(declaration);

  return createCapabilityComposable(
    {
      id: declaration.id,
      isReadOnly: isReadOnlyCapability(declaration),
      ssrForwarding,
      initialAvailability: handle.availability.getSnapshot(),
      initialState: handle.snapshot?.getSnapshot(),
      call: async (callInput, signal) =>
        await session.call(declaration, callInput, { signal }),
      fetchWire: async (callInput) => {
        const [outcome, listed] = await Promise.all([
          session.invoke(declaration.id, callInput),
          session.capabilities(),
        ]);
        const availability =
          listed.get(declaration.id) ?? handle.availability.getSnapshot();
        return { kind: "outcome", outcome, availability };
      },
      // oxlint-disable-next-line typescript/promise-function-async -- preserves synchronous decoding during SSR hydration
      decodeWire: (outcome) => decodeWireOutcome(declaration, outcome),
      subscribeAvailability: (listener) => {
        const sub = handle.availability.subscribe(listener);
        return () => {
          sub.unsubscribe();
        };
      },
      subscribeState:
        handle.snapshot === undefined
          ? undefined
          : (listener) => {
              const sub = handle.snapshot?.subscribe(listener);
              return () => {
                sub?.unsubscribe();
              };
            },
    },
    input,
    options
  );
}

interface EventSubscribeOptions {
  readonly signal: AbortSignal;
  readonly cursor?: string | undefined;
  readonly maxAgeMs?: number | undefined;
}

async function subscribeWithOptionalInput<Input, Payload>(
  targetHandle: {
    readonly subscribe: (
      input: Input,
      options?: EventSubscribeOptions
    ) => Promise<AsyncIterable<Occurrence<Payload>>>;
  },
  providedInput: MaybeRefOrGetter<Input> | undefined,
  subscribeOptions: EventSubscribeOptions
): Promise<AsyncIterable<Occurrence<Payload>>> {
  if (providedInput === undefined) {
    // SAFETY: AcidCat events with an optional/empty input schema accept `{}` when the caller omits input.
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- empty object is the AcidCat empty-input sentinel
    const emptyInput = {} as Input;
    return await targetHandle.subscribe(emptyInput, subscribeOptions);
  }
  return await targetHandle.subscribe(toValue(providedInput), subscribeOptions);
}

export function useEvent<Input = EmptyInput, Payload = EmptyInput>(
  declaration: SessionEvent<unknown, Input, Payload>,
  input?: MaybeRefOrGetter<Input>,
  options: UseEventOptions = {}
): UseEventReturn<Payload> {
  const { session } = requireTsContext();
  const handle = session.eventHandle(declaration);

  return createEventComposable(
    {
      run: async ({ cursor, maxAgeMs, signal, onOpen, onOccurrence }) => {
        const subscribeOptions: EventSubscribeOptions = {
          signal,
          cursor,
          maxAgeMs,
        };
        const stream = await subscribeWithOptionalInput(
          handle,
          input,
          subscribeOptions
        );
        if (signal.aborted) {
          return;
        }
        onOpen();
        for await (const occurrence of stream) {
          if (signal.aborted) {
            break;
          }
          onOccurrence(occurrence);
        }
      },
    },
    input,
    options
  );
}
