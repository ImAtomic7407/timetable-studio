import { ServiceError } from "../services/errors.js";
import { describeError, emit, HIDDEN, newId, runSpan, shape } from "./logger.js";

/**
 * Function-level tracing. `traced("users", usersModule)` hands back the same
 * functions, each of which now logs:
 *
 *   fn.call  — its arguments (secrets hidden)            debug
 *   fn.ok    — how long it took and what it returned      debug
 *   fn.fail  — the error: a refusal (4xx) is a warning, anything else an error
 *
 * and runs inside its own span, so every database call it makes is logged as
 * its child. Wrap at the import site, so the service files stay plain.
 */

type AnyFn = (...args: unknown[]) => unknown;

export type TraceOptions<T> = {
  /** Positional arguments that are secrets (a password, a raw card code). */
  secretArgs?: Partial<Record<keyof T, number[]>>;
  /** Functions whose return value is itself a secret (a normalised card code). */
  secretResults?: (keyof T)[];
};

const isClass = (fn: unknown) => typeof fn === "function" && /^class[\s{]/.test(Function.prototype.toString.call(fn));

function isRefusal(err: unknown): boolean {
  return err instanceof ServiceError && err.status < 500;
}

/** Run `fn` as a named step: logs start, finish and failure, and parents everything inside it. */
export function traceCall<R>(area: string, fn: string, args: unknown, body: () => R, hideResult = false): R {
  const span = newId(4);
  const started = performance.now();
  emit({ lvl: "debug", ev: "fn.call", msg: `${area}.${fn} called`, span, area, fn, data: args });

  const ms = () => Math.round((performance.now() - started) * 10) / 10;
  const ok = (value: unknown) => {
    emit({ lvl: "debug", ev: "fn.ok", msg: `${area}.${fn} finished in ${ms()} ms`, span, area, fn, ms: ms(), data: hideResult ? HIDDEN : shape(value) });
    return value;
  };
  const fail = (err: unknown) => {
    const refusal = isRefusal(err);
    const e = describeError(err, !refusal);
    emit({
      lvl: refusal ? "warn" : "error",
      ev: "fn.fail",
      msg: `${area}.${fn} ${refusal ? "refused" : "failed"} after ${ms()} ms: ${e.message}`,
      span, area, fn, ms: ms(), err: e,
      ...(refusal ? { status: (err as ServiceError).status } : {}),
    });
  };

  return runSpan(span, () => {
    let result: R;
    try {
      result = body();
    } catch (err) {
      fail(err);
      throw err;
    }
    if (result && typeof (result as { then?: unknown }).then === "function") {
      return (result as unknown as Promise<unknown>).then(ok, (err) => {
        fail(err);
        throw err;
      }) as R;
    }
    return ok(result) as R;
  });
}

export function traced<T extends object>(area: string, mod: T, opts: TraceOptions<T> = {}): T {
  const out: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(mod)) {
    if (typeof value !== "function" || isClass(value)) {
      out[name] = value;
      continue;
    }
    const secret = new Set(opts.secretArgs?.[name as keyof T] ?? []);
    const hideResult = opts.secretResults?.includes(name as keyof T) ?? false;
    const fn = value as AnyFn;
    out[name] = function (this: unknown, ...args: unknown[]) {
      const shown = args.map((a, i) => (secret.has(i) ? HIDDEN : shape(a)));
      return traceCall(area, name, shown, () => fn.apply(this, args), hideResult);
    };
  }
  return out as T;
}
