/** A binding result whose unchanged object or array displays the supplied text when inspected directly. */
export class PtcInspectableValue {
    /** The JSON object or array delivered unchanged to the program. */
    value;
    /** Text shown by a direct inspection of the unchanged value; empty text emits nothing. */
    text;
    /**
     * Associate an object or array with its host-authored inspection text.
     * @param value - Lossless JSON data retained for programmatic access.
     * @param text - Text to display instead of generic object formatting.
     */
    constructor(value, text) {
        this.value = value;
        this.text = text;
        Object.freeze(this);
    }
}
//# sourceMappingURL=inspectable-value.js.map