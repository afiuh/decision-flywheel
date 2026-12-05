import { Context, Service } from '@deepseek-ai/cordis';
import type { Entry } from '@deepseek-ai/cordis-plugin-loader';
declare module '@deepseek-ai/cordis' {
    interface Context {
        /** Persistent edits to the active profile's plugin configuration. */
        configEditor: ConfigEditor;
    }
}
/** Persist complete raw configs and profile rows, and apply them through the normal Loader path. */
export declare class ConfigEditor extends Service {
    private readonly ownerContext;
    static inject: string[];
    constructor(ownerContext: Context);
    /** The profile patch edited by this service. */
    get documentPath(): string;
    /** Addressable profile rows; nested Includes have independent configuration ownership.
     * @returns Active entries with unique profile patch ids.
     */
    entries(): Entry[];
    /** Read inherited and explicit profile values for the active entries.
     * @returns Detached layer values alongside their Loader entries. `inserted` marks a row that an `insert` item of
     * the profile patch lists directly; `remove()` accepts only such a row.
     */
    configuration(): Array<{
        entry: Entry;
        inherited: Record<string, unknown>;
        override: Record<string, unknown>;
        inserted: boolean;
    }>;
    private inherited;
    /** Validate, persist, and reconcile a plugin's next config; ordinary fields keep normal lifecycle rules.
     * @param entry Current Loader entry, also used to detect replacement during the write.
     * @param change Derive a raw config from the current entry and its inherited layer.
     * @returns Fulfillment after Loader reconciliation completes.
     */
    edit(entry: Entry, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>;
    /** Persist and reconcile a row's next config whether or not its plugin runs. An active plugin validates the config
     * as {@link edit} requires. A row that is switched off or failed stores the config as given, and its plugin
     * validates it when the row next starts. A row that is switched on must be active after the reconciliation, so a
     * row that fails again, or that waits for a service, rejects the write.
     * @param entry Current Loader entry, also used to detect replacement during the write.
     * @param change Derive a raw config from the current entry and its inherited layer.
     * @returns Fulfillment after Loader reconciliation completes.
     * @throws When the entry is gone, an active plugin rejects the config, a higher layer overrides the stored config, or
     * a row that is switched on does not start. In the last case the file gets its prior content back, and the Loader is
     * reconciled with the prior patches.
     */
    editRow(entry: Entry, change: (current: Record<string, unknown>, inherited: Record<string, unknown>) => Record<string, unknown>): Promise<void>;
    /** Add a row at the end of the profile patch, where no existing profile patch item applies to it, and start it.
     * @param row Row id, module name of the row's plugin, and the row's complete raw config.
     * @returns Fulfillment after Loader reconciliation completes with the row active, or switched off by a higher layer.
     * @throws When a row of the composed profile uses the id, a higher layer overrides the stored config, or the row does
     * not start. In the last case the file gets its prior content back, and the Loader is reconciled with the prior
     * patches.
     */
    insert(row: {
        id: string;
        name: string;
        config: Record<string, unknown>;
    }): Promise<void>;
    /** Remove a row that an `insert` item of the profile patch lists directly, together with the profile patch's
     * override items for that row.
     * @param entry Current Loader entry of the row.
     * @returns Fulfillment after Loader reconciliation completes.
     * @throws When the entry is gone, or no `insert` item of the profile patch lists the row: a bundle or a higher
     * layer adds it. After a rejected reconciliation the file gets its prior content back, and the Loader is reconciled
     * with the prior patches.
     */
    remove(entry: Entry): Promise<void>;
    private replaceConfig;
    /** Run one profile write under the profile lock, alone with respect to hot reloads. */
    private exclusive;
    /** Reconcile the Loader with the patch files as they are; `entry` must exist before and after.
     * @returns The composed patches a rejected write restores.
     */
    private synchronize;
    /** Apply a complete patch list to the running Loader tree; a row in `requiredIds` that is switched on must be active afterwards. */
    private reconcile;
    /** Rewrite the profile patch, refuse a config that a higher layer overrides, and reconcile the Loader. After a
     * rejected reconciliation the file has its prior content, the Loader is reconciled with the prior patches, and the
     * caller receives the rejection of its own write. When the prior patches do not reconcile either, that second
     * rejection is logged as a warning and the rows it names stay inactive. When the prior content cannot be written
     * back, the caller receives that failure and the file keeps the rejected content.
     * @param beforePatches Composed patches to restore after a rejected reconciliation.
     * @param expected Config each written row must have in the composed profile; these rows are required to start.
     * @param rewrite Edit the parsed profile patch in place.
     */
    private commit;
}
export default ConfigEditor;
//# sourceMappingURL=index.d.ts.map