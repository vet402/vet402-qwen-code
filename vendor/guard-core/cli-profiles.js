const words = (text) => text.split(/\s+/).filter(Boolean);
function options(def) {
    const method = words(def.method ?? "");
    const body = words(def.body ?? "");
    const forceGet = words(def.forceGet ?? "");
    const head = words(def.head ?? "");
    const noPay = words(def.noPay ?? "");
    return {
        value: new Set([...words(def.value ?? ""), ...method, ...body]),
        flag: new Set([...words(def.flag ?? ""), ...forceGet, ...head, ...noPay]),
        method: new Set(method),
        body: new Set(body),
        forceGet: new Set(forceGet),
        head: new Set(head),
        noPay: new Set(noPay),
    };
}
const X402_FETCH = options({
    value: "H header evmkey solanakey network protocol c configdir",
    flag: "json verbose debug nojson noverbose",
    method: "X method",
    body: "d body",
    noPay: "h help helpall version",
});
const X402_SERVER = options({
    value: "port protocol network evmkey solanakey model upstream c configdir",
    flag: "debug",
    noPay: "h help helpall version",
});
const AWAL_PAY = options({
    // -h is --headers here, not help.
    value: "q query h headers maxamount scheme correlationid",
    flag: "json",
    method: "X method",
    body: "d data",
    noPay: "help",
});
const TEMPO_REQUEST = options({
    value: "o output H header m timeout connecttimeout retries retrybackoff A useragent D dumpheader u user " +
        "retryhttp retryjitter bearer writemeta proxy maxredirs e referer maxspend n network c config " +
        "privatekey r rpc rpcurl color key funding maxfundingspend maxslippagebps paymentintent " +
        "paymentnetwork paymenttoken trustproofrealm format filteroutput tokenlimit tokenoffset",
    flag: "i include L location k insecure stream sse ssejson retryafter noproxy http2 http1.1 http1_1 " +
        "compressed O remotename v verbose s silent j jsonoutput t toonoutput allowcrossoriginpayment mach fulloutput",
    method: "X request",
    body: "d data json toon dataurlencode F form",
    forceGet: "G get",
    head: "I head",
    noPay: "h help V version dryrun offline schema llms llmsfull",
});
const AGENTCASH_GLOBAL_VALUES = "invite sessionid provider format";
const AGENTCASH_GLOBAL_FLAGS = "dev y yes q quiet v verbose stream nodev noyes noquiet noverbose nostream";
const AGENTCASH_FETCH = options({
    value: `H header headers timeout p paymentprotocol paymentnetwork maxamount ${AGENTCASH_GLOBAL_VALUES}`,
    flag: AGENTCASH_GLOBAL_FLAGS,
    method: "m method",
    body: "b body",
    noPay: "help version",
});
const MPPX_REQUEST = options({
    value: "a account c config currency H header M methodopt network paywith protocol r rpcurl session slippage " +
        "A useragent format filteroutput tokenlimit tokenoffset",
    flag: "autoswap confirm f fail i include k insecure L location s silent v verbose json fulloutput mcp " +
        "noautoswap noconfirm nofail noinclude noinsecure nolocation nosilent",
    method: "X method",
    body: "d data J jsonbody",
    noPay: "h help version llms llmsfull schema update",
});
const MPPX_OTHER = options({
    value: "e endpoint body query H header a account C challenge c config M methodopt network paywith r rpcurl slippage",
    flag: "v verbose y yes j outputjson autoswap",
    noPay: "h help version schema dryrun",
});
// 1.7.1 takes `--auth <path>` and the output options out of the arguments first, wherever they stand.
const LINK_GLOBAL = options({
    value: "auth filteroutput format tokenlimit tokenoffset",
    flag: "json update verbose fulloutput help llms llmsfull schema tokencount mcp",
    noPay: "help llms llmsfull schema",
});
const LINK_MPP_PAY = options({
    value: "spendrequestid approvedchallenge context amount paymentmethodid header H method data " +
        "auth filteroutput format tokenlimit tokenoffset",
    flag: "json update verbose test approve useapprovalpolicy fulloutput tokencount mcp",
    method: "X method",
    body: "d data",
    noPay: "help llms llmsfull schema",
});
export const CLI_PROFILES = {
    "x402-proxy": {
        global: X402_FETCH,
        subcommandFirst: true,
        direct: { options: X402_FETCH, method: "GET", bodyKeepsMethod: true },
        pay: {
            fetch: { options: X402_FETCH, method: "GET", bodyKeepsMethod: true },
            mcp: { options: X402_SERVER, method: "POST" },
            "mcp proxy": { options: X402_SERVER, method: "POST" },
            serve: { options: X402_SERVER, method: "POST", urlUnknown: true },
            claude: { options: X402_SERVER, method: "POST", urlUnknown: true },
        },
        noPay: new Set(["mcp add", "wallet", "config", "setup", "status", "help"]),
    },
    awal: {
        global: options({ noPay: "h help V version" }),
        pay: { "x402 pay": { options: AWAL_PAY, method: "GET", bodyKeepsMethod: true } },
        noPay: new Set([
            "x402", "x402 bazaar", "x402 details", "x402 help", "status", "balance", "address", "show", "auth",
            "logout", "send", "revoke", "trade", "quit", "telemetry", "persistence", "help",
        ]),
    },
    tempo: {
        global: TEMPO_REQUEST,
        pay: { request: { options: TEMPO_REQUEST, method: "GET" } },
        noPay: new Set([
            "wallet", "add", "remove", "update", "list", "help", "status", "balance", "config", "init", "version",
            "node", "db", "download", "consensus", "import", "stage", "p2p", "test-vectors", "dump-genesis",
        ]),
    },
    agentcash: {
        global: options({ value: AGENTCASH_GLOBAL_VALUES, flag: AGENTCASH_GLOBAL_FLAGS, noPay: "help version" }),
        pay: {
            fetch: { options: AGENTCASH_FETCH, method: "GET", bodyKeepsMethod: true },
            "fetch-auth": { options: AGENTCASH_FETCH, method: "GET", bodyKeepsMethod: true },
        },
        noPay: new Set([
            "check", "try", "search", "discover", "register", "add", "origins", "sessions", "onboard", "wallet",
            "accounts", "balance", "redeem", "settings", "report-error", "bridge", "server", "install", "fund",
            "help", "view", "mcp", "version",
        ]),
    },
    mppx: {
        global: MPPX_REQUEST,
        direct: { options: MPPX_REQUEST, method: "GET" },
        pay: {
            // validate pays every endpoint it discovers; sign authorizes the challenge it is given.
            validate: { options: MPPX_OTHER, method: "GET", urlUnknown: true },
            sign: { options: MPPX_OTHER, method: "GET", urlUnknown: true },
        },
        noPay: new Set([
            "account", "sessions", "inspect", "init", "services", "discover", "stripe", "completions", "mcp",
            "skills", "skill", "help",
        ]),
    },
    "link-cli": {
        global: LINK_GLOBAL,
        pay: {
            "mpp pay": { options: LINK_MPP_PAY, method: "GET" },
            "ucp checkout complete": {
                options: options({
                    value: "auth spendrequestid business filteroutput format tokenlimit tokenoffset",
                    flag: "json update verbose fulloutput help llms llmsfull schema tokencount mcp",
                    noPay: "help llms llmsfull schema",
                }),
                method: "POST",
                urlUnknown: true,
            },
        },
        noPay: new Set([
            "auth", "auth login", "auth logout", "auth status", "auth upgrade",
            "mpp", "mpp decode",
            "spend-request", "spend-request list", "spend-request retrieve", "spend-request create",
            "spend-request update", "spend-request cancel", "spend-request request-approval",
            "payment-methods", "payment-methods list", "payment-methods add",
            "shipping-address", "shipping-address list",
            "user-info", "user-info retrieve",
            "approval-policy", "approval-policy retrieve",
            "attestations", "attestations list", "attestations pop", "attestations request",
            "credentials", "credentials list", "credentials present", "credentials request",
            "identity",
            "report", "balances", "sources", "transactions", "insights",
            "holdings", "holdings list", "tax-lots", "tax-lots list",
            // Only "ucp checkout complete" pays. The rest search, or open and change a checkout.
            "ucp", "ucp catalog", "ucp catalog search", "ucp checkout", "ucp checkout create",
            "ucp checkout update", "ucp checkout retrieve", "ucp checkout cancel",
            "demo", "onboard", "serve", "help", "completions", "mcp", "skills", "skill",
            "test-helpers", "test-helpers spend-request", "test-helpers spend-request approve",
            "web-bot-auth", "web-bot-auth sign",
        ]),
    },
};
/** Other binary names of the same CLI: `tempo-request <url>` is `tempo request <url>`. */
export const CLI_ALIASES = {
    "tempo-request": ["tempo", "request"],
    "@stripe/link-cli": ["link-cli"],
};
