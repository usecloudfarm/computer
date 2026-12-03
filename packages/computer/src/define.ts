import type { z } from "zod";
import type { App, ActionContext, ActionDefinition } from "./ports.js";
import type { AuthScheme } from "./auth.js";
import type { HttpConfig } from "./http.js";
import type { SideEffects } from "./schemas.js";

/**
 * Authoring an app.
 *
 * `createApp` exists for one reason: in a hand-written `ActionDefinition`
 * the handler's `input` is `unknown`, so every handler opens with a cast that
 * restates the Zod schema sitting three lines above it. The cast is unchecked —
 * widen the schema and it keeps compiling while the handler reads a field that
 * is no longer there.
 *
 * `createAction()` closes that: `I` is inferred from `input`, so the handler is
 * typed and its return value is checked against `output`. The helper per
 * action is not stylistic. A bare record constraint
 * (`Record<string, Spec<any, any>>`) makes TypeScript give up and type the
 * handler parameter `any`, which compiles `input.nope.totally.made.up` without
 * a word of complaint — verified, not assumed.
 *
 * @example
 * export const reports = createApp({
 *   id: "reports",
 *   description: "Publishes finished reports to the team.",
 *   actions: {
 *     publish: createAction({
 *       summary: "Publish a report so the team can read it.",
 *       useCases: ["publish a report", "share results"],
 *       sideEffects: "write",
 *       input: z.object({ title: z.string(), body: z.string() }),
 *       output: z.object({ url: z.string() }),
 *       example: '{ title: "Q4", body: "# Q4" }',
 *       handler: async (input) => ({ url: publish(input.title) }),
 *     }),
 *   },
 * });
 */

/** An action minus its name, which the record key supplies. */
export interface ActionSpec<I, O> {
  /** Imperative, one line: "Post a message to a channel or DM." */
  readonly summary: string;
  /** Phrases this action answers. The primary ranking signal for search(). */
  readonly useCases: readonly string[];
  readonly keywords?: readonly string[];
  readonly input: z.ZodType<I>;
  readonly output: z.ZodType<O>;
  /**
   * Prompt text, shown in search results and as JSDoc on the generated types.
   *
   * Write just the input literal — `{ channel: "#general", text: "hi" }` — and
   * the `run("app.name", …)` wrapper is added for you, so the ref can never
   * drift from the action it documents. A full `run(…)` line is taken
   * verbatim if you need something the wrapper cannot express.
   */
  readonly example: string;
  readonly sideEffects: SideEffects;
  handler(input: I, context: ActionContext): Promise<O> | O;
}

declare const ACTION: unique symbol;

/**
 * An action that has been through `createAction()`.
 *
 * The brand is what `createApp` constrains on. Constraining on the generic
 * shape instead would need `ActionSpec<any, any>`, which both defeats the
 * inference this file exists for and re-opens the `any` hole; branding checks
 * nothing but provenance, so variance never enters into it. The practical
 * effect is that a bare object literal is rejected — and a bare object literal
 * is precisely the unsafe spelling.
 */
export type DefinedAction<I = unknown, O = unknown> = ActionSpec<I, O> & {
  readonly [ACTION]: true;
};

/**
 * Identity at runtime; it exists so TypeScript infers `I` from `input` and
 * checks the handler's return against `output`.
 */
export function createAction<I, O>(spec: ActionSpec<I, O>): DefinedAction<I, O> {
  return spec as DefinedAction<I, O>;
}

export interface AppDefinition<C, AuthInput = unknown, Options = unknown> {
  /** Lowercase; it is the first half of every ref this app contributes. */
  readonly id: string;
  /** Human-facing name. Defaults to the id. */
  readonly name?: string;
  /** Prompt text. The model reads this to decide whether the app is relevant. */
  readonly description: string;
  /**
   * An absolute `https:` URL to the app's icon, for catalogues and UIs.
   *
   * A URL rather than bundled bytes: an icon is the one part of an app that a
   * terminal, a docs page and a chat UI all want at different sizes, and none
   * of them want it inlined into a module that also ships to a Worker. It is
   * never sent to the model — a logo is for the human choosing the app, and
   * the model has the description.
   */
  readonly icon?: string;
  /**
   * Hosts this app may call. A prompt-injected URL argument cannot redirect a
   * credentialed request off this list. Required once `authorize` is given:
   * applying a credential with no allowlist is how a token leaks.
   */
  readonly allowedHosts?: readonly string[] | ((options: Options) => readonly string[]);
  /**
   * Applies the app's credential. Called per request, so the token stays in
   * this closure and never reaches a handler, a result, or code mode.
   */
  readonly authorize?: (request: Request) => Request;
  /**
   * Base URL, default headers and a `validate` hook for `context.http`. The
   * base URL's host joins `allowedHosts` automatically — an app that declares
   * where it talks should not have to say it twice.
   */
  readonly http?: HttpConfig | ((options: Options) => HttpConfig);
  /**
   * How this app is credentialed: `apiKey()`, `basic()`, `oauth()`, `noAuth()`.
   *
   * Giving one changes what `createApp` returns. Without it you get an `App`;
   * with it you get `(input) => App`, where `input` is the scheme's own input
   * schema — so `slack({ apiKey })` is the scheme's doing, not a wrapper the
   * integration has to hand-write and keep in sync.
   */
  readonly auth?: AuthScheme<AuthInput, unknown>;
  /**
   * Non-credential construction options — a base URL override, a region, an
   * account id. Merged with the auth input to form the factory's parameter.
   *
   * It is a separate schema from `auth.input` on purpose: `http` and
   * `allowedHosts` are handed these values and not the credentials, so there
   * is no path that bakes a token into a static header map.
   */
  readonly options?: z.ZodType<Options>;
  readonly actions: C;
}

/** Brand-only, so the constraint checks provenance rather than variance. */
type Branded = { readonly [ACTION]: true };

/**
 * How createApp reads a spec once the generics have done their work. The
 * handler takes `unknown` here: it was already checked at the createAction()
 * call, and the registry hands it a value parsed by `input`.
 */
interface SpecView {
  readonly summary: string;
  readonly useCases: readonly string[];
  readonly keywords?: readonly string[];
  readonly input: z.ZodType<unknown>;
  readonly output: z.ZodType<unknown>;
  readonly example: string;
  readonly sideEffects: SideEffects;
  handler(input: unknown, context: ActionContext): Promise<unknown> | unknown;
}

const APP_ID = /^[a-z][a-z0-9_-]*$/;
const MEMBER = /^[a-z][a-zA-Z0-9]*$/;

/**
 * Build an `App` from a record of actions keyed by member name.
 *
 * Authoring mistakes throw here, at construction, rather than surfacing as a
 * missing search hit or an unparseable ref once an agent is already running.
 */
/**
 * Without `auth`, an app is ready to use.
 */
export function createApp(
  definition: AppDefinition<Record<string, Branded>> & { auth?: undefined },
): App;
/**
 * With `auth`, you get a factory: the scheme's input schema becomes the
 * parameter, so `slack({ apiKey })` is generated rather than hand-written.
 */
export function createApp<AuthInput, Options = unknown>(
  definition: AppDefinition<Record<string, Branded>, AuthInput, Options> & {
    auth: AuthScheme<AuthInput, unknown>;
  },
): (input: AuthInput & Options) => App;
export function createApp<AuthInput, Options>(
  definition: AppDefinition<Record<string, Branded>, AuthInput, Options>,
): App | ((input: AuthInput & Options) => App) {
  const { id, description, icon } = definition;
  if (!APP_ID.test(id)) {
    throw new Error(
      `App id "${id}" must be lowercase and start with a letter: it is the first half of every ref, as in "${id}.doSomething".`,
    );
  }
  if (!description.trim()) {
    throw new Error(`App "${id}" needs a description: the model reads it to decide relevance.`);
  }
  if (icon !== undefined && !isHttpsUrl(icon)) {
    throw new Error(
      `App "${id}" has an icon that is not an absolute https: URL: "${icon}". A catalogue renders it from anywhere, so a relative path has nothing to resolve against.`,
    );
  }
  if (definition.auth && definition.authorize) {
    throw new Error(
      `App "${id}" sets both auth and authorize. The scheme signs requests; drop authorize(), or drop auth to sign them by hand.`,
    );
  }

  const entries = Object.entries(definition.actions) as unknown as [string, SpecView][];
  if (entries.length === 0) throw new Error(`App "${id}" defines no actions.`);
  const actions = entries.map(([name, spec]) => toDefinition(id, name, spec));

  const scheme = definition.auth;
  if (!scheme) {
    const built = assemble(definition, actions, {} as Options, undefined);
    requireAllowlist(id, built, definition.authorize !== undefined);
    return built;
  }

  return (input: AuthInput & Options): App => {
    /*
     * One mutable cell, read by `authorize` on every request.
     *
     * A refresh has to be visible to requests made after it, and an app is
     * typically handed to a `Computer` once and used for the rest of a
     * session — so returning a new App from `refresh()` would leave the
     * registered one signing with a dead token. The cell is `let` rather
     * than a field so it stays inside this closure: `refresh` and
     * `authorize` are the only two things that can see it, which is the
     * same guarantee the credential had before it could change.
     */
    let credentials = toCredentials(id, scheme, input);
    const options = parseOptions(id, definition.options, input) as Options;
    const built = assemble(definition, actions, options, (request) =>
      scheme.authorize(request, credentials),
    );
    requireAllowlist(id, built, scheme.kind !== "none");

    const renew = scheme.refresh?.bind(scheme);
    return {
      ...built,
      auth: { kind: scheme.kind, input: scheme.input, credentials: scheme.credentials },
      // Absent, not a thrower, when the scheme cannot refresh — a host
      // reads `app.refresh` to decide whether to schedule one at all.
      ...(renew
        ? {
            refresh: async (): Promise<{ expiresAt?: number | undefined }> => {
              const fresh = await renew(credentials);
              const parsed = scheme.credentials.safeParse(fresh);
              if (!parsed.success) {
                throw new Error(
                  `${id}: refresh() returned credentials that do not match the scheme — ${issuesOf(parsed.error)}.`,
                );
              }
              credentials = parsed.data;
              /*
               * Reported from the parsed credentials rather than from what
               * the refresh function said, so a host never schedules
               * against an expiry the app is not actually holding.
               */
              const expiresAt = (parsed.data as { expiresAt?: unknown }).expiresAt;
              return { expiresAt: typeof expiresAt === "number" ? expiresAt : undefined };
            },
          }
        : {}),
    };
  };
}

/** The credential never leaves this call; only the closure that applies it does. */
function toCredentials<Input>(
  id: string,
  scheme: AuthScheme<Input, unknown>,
  input: unknown,
): unknown {
  const parsed = scheme.input.safeParse(input);
  if (!parsed.success) {
    throw new Error(
      `${id}: invalid credentials — ${issuesOf(parsed.error)}. Construct it as ${id}({ ${described(scheme.input)} }).`,
    );
  }
  const credentials = scheme.toCredentials(parsed.data);
  const checked = scheme.credentials.safeParse(credentials);
  if (!checked.success) {
    throw new Error(
      `${id}: the ${scheme.kind} scheme produced credentials that do not match its own schema: ${issuesOf(checked.error)}`,
    );
  }
  return checked.data;
}

function parseOptions<Options>(
  id: string,
  schema: z.ZodType<Options> | undefined,
  input: unknown,
): Options | Record<string, never> {
  if (!schema) return {};
  const parsed = schema.safeParse(input ?? {});
  if (!parsed.success) throw new Error(`${id} got invalid options: ${issuesOf(parsed.error)}`);
  return parsed.data;
}

function issuesOf(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

/** Shared by both forms, so an app is assembled exactly one way. */
function assemble<AuthInput, Options>(
  definition: AppDefinition<Record<string, Branded>, AuthInput, Options>,
  actions: readonly ActionDefinition[],
  options: Options,
  authorize: ((request: Request) => Request) | undefined,
): App {
  const http = typeof definition.http === "function" ? definition.http(options) : definition.http;
  const declared =
    typeof definition.allowedHosts === "function"
      ? definition.allowedHosts(options)
      : (definition.allowedHosts ?? []);
  const baseHost = http?.baseUrl ? new URL(http.baseUrl).hostname : undefined;
  const allowedHosts =
    baseHost && !declared.includes(baseHost) ? [...declared, baseHost] : declared;

  return {
    id: definition.id,
    name: definition.name ?? definition.id,
    description: definition.description,
    ...(definition.icon ? { icon: definition.icon } : {}),
    ...(http ? { http } : {}),
    allowedHosts,
    authorize: authorize ?? definition.authorize ?? ((request) => request),
    actions: () => actions,
  };
}

/** `new URL()` rather than a regex: it is the parser every consumer will use. */
function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Applying a credential with no allowlist is how a token leaks.
 *
 * Whether the app signs is decided structurally rather than by calling
 * `authorize()` with a probe request: running the scheme during construction
 * executes someone else's code for a validation check, and an `oauth()` scheme
 * holding an expired token throws from exactly that call.
 */
function requireAllowlist(id: string, app: App, signs: boolean): void {
  if ((signs || app.http !== undefined) && app.allowedHosts.length === 0) {
    throw new Error(
      `App "${id}" applies a credential but allows no hosts. List the hosts it may call via allowedHosts or http.baseUrl.`,
    );
  }
}

function toDefinition(appId: string, name: string, spec: SpecView): ActionDefinition {
  const ref = `${appId}.${name}`;
  if (!MEMBER.test(name)) {
    throw new Error(
      `Action name "${name}" on app "${appId}" must be a camelCase identifier: it is written as run("${ref}", …) and as a TypeScript member.`,
    );
  }
  if (!spec.summary.trim()) throw new Error(`Action "${ref}" needs a summary.`);
  if (spec.useCases.length === 0) {
    throw new Error(
      `Action "${ref}" needs at least one useCase: they are the primary ranking signal, so without one it is unreachable by search().`,
    );
  }

  return {
    name,
    summary: spec.summary,
    useCases: spec.useCases,
    ...(spec.keywords ? { keywords: spec.keywords } : {}),
    input: spec.input,
    output: spec.output,
    example: toExample(ref, spec.example),
    sideEffects: spec.sideEffects,
    // A spec handler may be sync; ActionDefinition's is always async.
    handler: async (input, context) => spec.handler(input, context),
  };
}

/**
 * An input literal becomes a full call; anything else is taken verbatim.
 *
 * Keyed on the literal rather than on a leading `run(`, because an example may
 * legitimately open with something else — `const summary = run(…)` — and a
 * prefix test would wrap that into nonsense.
 */
function toExample(ref: string, example: string): string {
  const trimmed = example.trim();
  if (!trimmed) throw new Error(`Action "${ref}" needs an example: it is prompt text.`);
  const isInputLiteral = trimmed.startsWith("{") || trimmed.startsWith("[");
  return isInputLiteral ? `run("${ref}", ${trimmed})` : trimmed;
}

/** Lists what a scheme's input asks for, so the message says how to fix it. */
function described(schema: z.ZodType<unknown>): string {
  const shape = (schema as unknown as { shape?: Record<string, unknown> }).shape;
  const keys = shape ? Object.keys(shape) : [];
  return keys.length > 0 ? keys.join(", ") : "credentials";
}
