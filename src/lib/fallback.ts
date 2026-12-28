// What happens when a model can't be reached: chain() hands the call to the
// next model, and outage() makes a model fail on purpose to rehearse it. This
// file imports neither `server-only` nor `@/lib/config`, because the terminal
// scripts (cli/) load it as plain Node.
import { APICallError, wrapLanguageModel } from "ai";

import { anthropic, openai } from "./providers";
import type { ConcreteModel } from "./routing";
// tracing.ts imports this file too, so use neither while the modules load.
import { errorLabel, withTrace } from "./tracing";

/**
 * One model that tries these in order. The next one gets the same call when a
 * model is down, overloaded or rate limited. A bad request or key fails at
 * once, since it would fail anywhere, and so does a call the caller gave up
 * on. A stream moves on only before it starts: after that, part of the reply
 * is already on the page. It goes by the first model's id. The next call's
 * trace names the model that failed and why.
 */
export function chain(models: readonly ConcreteModel[]): ConcreteModel {
  // An empty middleware brings a model of an older version up to this one's.
  const current = models.map((model) =>
    wrapLanguageModel({ model, middleware: [] }),
  );
  return current.reduceRight((next, model) =>
    wrapLanguageModel({
      model,
      middleware: {
        specificationVersion: "v4",
        async wrapGenerate({ doGenerate, params }) {
          try {
            return await doGenerate();
          } catch (error) {
            if (!transient(error, params.abortSignal)) throw error;
            return withTrace(failed(model.modelId, error), () =>
              next.doGenerate(params),
            );
          }
        },
        async wrapStream({ doStream, params }) {
          try {
            return await doStream();
          } catch (error) {
            if (!transient(error, params.abortSignal)) throw error;
            return withTrace(failed(model.modelId, error), () =>
              next.doStream(params),
            );
          }
        },
      },
    }),
  );
}

/** What the next model's trace says about the one that failed. */
const failed = (model: string, error: unknown) => ({
  fallbackFrom: model,
  fallbackReason: errorLabel(error),
});

/** Whether another model could answer. The adapters mark 408, 429 and 5xx. */
function transient(error: unknown, signal: AbortSignal | undefined): boolean {
  if (signal?.aborted) return false;
  return APICallError.isInstance(error) && error.isRetryable;
}

const LISTED = [...anthropic().models, ...openai().models].map(({ id }) => id);

/**
 * The listed id of the model that answered, to price its call by. A chain goes
 * by its first model's id, and a reply can name a dated version of a listed
 * model, so this is the longest listed id that `answered` starts with. When
 * none matches, it is `first`.
 */
export function answeredBy(answered: string | undefined, first: string) {
  return (
    LISTED.filter((id) => answered?.startsWith(id)).reduce(
      (best, id) => (id.length > best.length ? id : best),
      "",
    ) || first
  );
}

/** The failure of a rehearsed outage. Its message holds no content. */
export class SimulatedOutage extends APICallError {
  constructor(name: string) {
    super({
      message: `Simulated outage of ${name}`,
      url: "",
      requestBodyValues: {},
      statusCode: 503,
      isRetryable: true,
    });
  }
}

/**
 * The model, failing every call with a 503 before the network when `name` is
 * its provider or its id. Otherwise the model itself.
 */
export function outage(
  model: ConcreteModel,
  provider: string,
  name: string | undefined,
): ConcreteModel {
  if (!name || (name !== provider && name !== model.modelId)) return model;
  const fail = async (): Promise<never> => {
    throw new SimulatedOutage(name);
  };
  return wrapLanguageModel({
    model,
    middleware: {
      specificationVersion: "v4",
      wrapGenerate: fail,
      wrapStream: fail,
    },
  });
}
