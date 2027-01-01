/**
 * Argument tables of the payment CLIs, read from the published argument definitions.
 * Versions and files are listed in SOURCES.md. Long names are written without dashes and case,
 * so `--evm-key`, `--evmKey` and `--EVMKEY` are one entry.
 */
export type CliOptions = {
    /** Options that consume a value. Short names are one letter, case sensitive. */
    value: ReadonlySet<string>;
    /** Options without a value. */
    flag: ReadonlySet<string>;
    /** Options whose value is the HTTP method (also listed in `value`). */
    method: ReadonlySet<string>;
    /** Options whose value is a request body (also listed in `value`). They imply POST. */
    body: ReadonlySet<string>;
    /** Flags that keep the method at GET although a body option is present. */
    forceGet: ReadonlySet<string>;
    /** Flags that send HEAD. */
    head: ReadonlySet<string>;
    /** Flags with which nothing is paid (help, version, dry run). */
    noPay: ReadonlySet<string>;
};
export type PayForm = {
    options: CliOptions;
    /** Method when no option sets one. */
    method: string;
    /** The seller is chosen by the CLI or by a file, so the URL cannot be read from the command. */
    urlUnknown?: boolean;
    /** A body does not change the method: `awal x402 pay -d '{}' <url>` sends GET. */
    bodyKeepsMethod?: boolean;
};
export type CliProfile = {
    /** Options accepted before the subcommand. */
    global: CliOptions;
    /** Paying subcommands, written with single spaces. */
    pay: Readonly<Record<string, PayForm>>;
    /** Subcommands that never pay a seller. A word pair such as "mcp add" wins over "mcp". */
    noPay: ReadonlySet<string>;
    /** Form used when the first word is not a subcommand (`x402-proxy <url>`). */
    direct?: PayForm;
    /** Only the first argument can name the subcommand (`x402-proxy --verbose status` fetches "status"). */
    subcommandFirst?: boolean;
};
export declare const CLI_PROFILES: Readonly<Record<string, CliProfile>>;
/** Other binary names of the same CLI: `tempo-request <url>` is `tempo request <url>`. */
export declare const CLI_ALIASES: Readonly<Record<string, readonly [string, ...string[]]>>;
