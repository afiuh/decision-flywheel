/**
 * Service Definition for the PTC execution capability seam that runs one model-written program against host async bindings.
 * Runtimes know nothing about tools or sessions; consumers own those concerns.
 * @module @deepseek-ai/dsh-ptc-runtime
 */
import { Service } from '@deepseek-ai/cordis';
import { HarnessError } from '@deepseek-ai/dsh-error';
export { PtcImage } from "./image.js";
export { PtcInspectableValue } from "./inspectable-value.js";
/** Output globals reserved for the runtime's console, inspection function, and image constructor. */
export const RESERVED_BINDING_GLOBALS = new Set(['console', 'inspect', 'Image']);
/** Error fields unavailable as PtcBindingErrorClass.memberNameProperty. */
export const RESERVED_ERROR_MEMBERS = new Set(['name', 'message', 'stack']);
/** ECMAScript keywords and strict-mode names unavailable as binding globals or error class names. */
export const RESERVED_BINDING_WORDS = new Set([
    'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do',
    'else', 'enum', 'export', 'extends', 'false', 'finally', 'for', 'function', 'if', 'import', 'in',
    'instanceof', 'new', 'null', 'return', 'super', 'switch', 'this', 'throw', 'true', 'try', 'typeof',
    'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'implements', 'interface', 'package',
    'private', 'protected', 'public', 'arguments', 'eval',
]);
/**
 * Every {@link PtcRuntimeError} code:
 * - `PTC_RUNTIME_UNAVAILABLE`: the runtime was disposed, or a retained environment's cleanup is
 *   incomplete; release the owner or reload the runtime before running more programs.
 * - `PTC_RUNTIME_CONFLICT`: a program is already running for the same state owner, or the owner's
 *   retained environment was launched under a different sandbox policy; wait, or release the owner.
 * - `PTC_RUNTIME_INVALID_ARGUMENT`: the consumer passed a request or spec that violates this contract,
 *   such as a relative `cwd` or an unresolved spec.
 */
export const PTC_RUNTIME_ERROR_CODES = [
    'PTC_RUNTIME_UNAVAILABLE',
    'PTC_RUNTIME_CONFLICT',
    'PTC_RUNTIME_INVALID_ARGUMENT',
];
/** Contract misuse a {@link PtcRuntime} rejects; `code` is one of {@link PTC_RUNTIME_ERROR_CODES}. */
export class PtcRuntimeError extends HarnessError {
    code;
    constructor(message, code, options) {
        super(message, code, options);
        this.name = 'PtcRuntimeError';
        this.code = code;
    }
}
/**
 * Registers one `ctx.ptcRuntime` implementation. Program, budget, abort, and substrate
 * failures resolve in {@link PtcRunResult}; only Service Definition contract misuse rejects, with
 * {@link PtcRuntimeError}. Implementations bridge structured-cloneable bindings, materialize each declared namespace rejection
 * class, treat programs as hostile peers, isolate distinct state owners, and
 * terminate and await in-flight runs during disposal.
 */
export class PtcRuntime extends Service {
    /** Source evaluation form, independent of whether the provider retains state for an owner. */
    get programFormat() { return 'function-body'; }
    /** Whether this provider retains program memory across runs for the same stateOwner. */
    get retainsState() { return false; }
    /**
     * Release an owner's retained environment and await its execution resources.
     * Stateless providers have no retained resources to release.
     * @param owner - The exact object supplied as the request's state owner.
     * @returns Completion after all owned execution resources have been released.
     * @throws When managed resource cleanup fails.
     */
    release(owner) { void owner; return Promise.resolve(); }
    /**
     * Register source evaluated once when each execution environment is created.
     * Registration must precede the first run admission; only one initializer may
     * be registered. Current bindings are installed before initialization. Its
     * completion is discarded; logs, timeout, cancellation and output bounds share
     * the first run. Initialization failure discards the environment without
     * executing the user program or rolling back external effects.
     * @param program - Initialization source in the provider's language and format.
     * @returns An idempotent async disposer that stops admission, cancels and drains
     * admitted runs, and releases environments. Failed cleanup blocks execution
     * until the disposer succeeds on retry. The caller owns this disposer.
     * @throws When unsupported, registered twice, registered after admission, or invalid.
     */
    registerEnvironmentInitializer(program) {
        void program;
        throw new Error('PTC runtime: environment initialization is unsupported');
    }
    /** Provider-owned program usage guidance for consumers to present alongside the source language. */
    get executionInstructions() { return ''; }
    /** Deployment file-policy mode, or undefined for a provider without confinement support. */
    get sandboxMode() { return undefined; }
    /** Configured numeric elapsed-time defaults and cap, or undefined when per-call overrides are unsupported. */
    get timeout() { return undefined; }
    constructor(ctx) {
        super(ctx, 'ptcRuntime');
    }
}
export default PtcRuntime;
//# sourceMappingURL=index.js.map