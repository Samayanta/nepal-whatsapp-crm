/**
 * Structured per-send template parameters (moved out of the deleted
 * Meta transport — the shape is provider-neutral): values for the
 * variable-bearing fields of a saved template, resolved at send time.
 */
export interface SendTimeParams {
  /**
   * Values for the body variables, in `extractTemplateVariables` order:
   * {{1}}, {{2}}, … or named variables sorted by name.
   */
  body?: string[];
  /** Value for TEXT-header {{1}}, when the header has a variable. */
  headerText?: string;
  /** Override the template's static media URL for this send. */
  headerMediaUrl?: string;
  /** Send-time override resolved to an app-internal media URL. */
  headerMediaId?: string;
  /**
   * Per-button overrides keyed by the button's index in the
   * template's `buttons` array. Used for URL buttons with a {{1}}
   * suffix and for COPY_CODE buttons whose example you want to
   * override at send time.
   */
  buttonParams?: Record<number, string>;
}
