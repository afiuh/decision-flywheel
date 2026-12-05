/** Canonical tool-definition fixtures for repository tests. @module @deepseek-ai/dsh-tool-testkit */
import type { Context } from '@deepseek-ai/cordis';
import type { ContentBlock } from '@deepseek-ai/dsh-llm';
import type { DefineToolOptions, InferArgs, ParameterSchemaSpec, ToolDefinition, ToolExecutionInput, ToolExecutionResult, ToolRunContext } from '@deepseek-ai/dsh-tools';
declare const CONTENT_VALUE_SCHEMA: {
    readonly type: "array";
    readonly items: {
        readonly type: "json";
    };
};
/** Options for a fixture whose canonical value is its rendered content array. */
export type ContentToolFixtureOptions<S extends ParameterSchemaSpec> = Omit<DefineToolOptions<S, typeof CONTENT_VALUE_SCHEMA>, 'output' | 'execute'> & {
    /** Produce the fixture's content blocks as its canonical test value. */
    execute(args: InferArgs<S>, exec: ToolRunContext): Promise<ContentBlock[]>;
};
/**
 * Define a test fixture that deliberately uses its content blocks as the
 * canonical JSON value. Product tools must declare domain-owned DTOs instead.
 * @param options - ordinary fixture fields plus a content-producing body.
 * @returns a registry-ready tool with an explicit JSON-array output contract.
 * @internal
 */
export declare function defineContentToolFixture<const S extends ParameterSchemaSpec>(options: ContentToolFixtureOptions<S>): ToolDefinition;
/**
 * Exercise invocation stages directly, preserving parsed and nested test inputs.
 * The call resolves the entry `ctx.tools.get()` returns, so the context needs a
 * selected root; a PTC root resolves only its program entry. Use
 * executeModelToolFixture for a complete single-call batch.
 * @param ctx - context owning the tool definitions, the selected root, and execution policy.
 * @param input - parsed invocation, including nested identity when testing a composite.
 * @returns the settled capability result.
 * @internal
 */
export declare function executeToolFixture(ctx: Context, input: ToolExecutionInput): Promise<ToolExecutionResult>;
/**
 * Exercise invocation stages for one known definition without a registry lookup,
 * such as a program binding under a PTC root, which `ctx.tools.get()` does not resolve.
 * @param ctx - context owning the execution policy.
 * @param definition - the definition the call runs when its name matches.
 * @param input - parsed invocation, including nested identity when testing a composite.
 * @returns the settled capability result.
 * @internal
 */
export declare function executeDefinitionFixture(ctx: Context, definition: ToolDefinition, input: ToolExecutionInput): Promise<ToolExecutionResult>;
/**
 * Run one raw call through `ctx.tools.execute()` without root Session logging.
 * @param ctx - context owning the selected root registry.
 * @param input - JSON arguments, optional Agent supplying scoped tools and tool context, and optional model step.
 * @returns the single settled result.
 * @internal
 */
export declare function executeModelToolFixture(ctx: Context, input: Pick<ToolExecutionInput, 'callId' | 'name' | 'arguments' | 'signal' | 'agent' | 'toolStep'>): Promise<ToolExecutionResult>;
/** The parts of a prompt assembly that name the tools one model step can call. */
export interface StepToolAssembly {
    readonly tools: readonly {
        readonly name: string;
    }[];
    readonly sections: readonly {
        readonly name: string;
        readonly text: string;
    }[];
}
/**
 * List the tools one assembled model step can call: its declared entries, or,
 * when the step declares a PTC program entry, the bindings its `tools:sdk`
 * section declares in `ToolArgsMap`.
 * @param assembly - prompt assembly of a step captured with `ToolStep.capture()`.
 * @returns tool names, sorted.
 * @internal
 */
export declare function stepToolNames(assembly: StepToolAssembly): string[];
export {};
//# sourceMappingURL=index.d.ts.map