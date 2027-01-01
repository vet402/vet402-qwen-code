import { CLI_ALIASES, CLI_PROFILES } from "./cli-profiles.js";
/** npm / skill payment CLI binaries (paying invocations only). */
export const DEFAULT_PAYMENT_CLIS = ["x402-proxy", "awal", "tempo", "agentcash", "mppx", "link-cli"];
const MAX_DEPTH = 12;
/** Nested parentheses, substitutions and quotes in one script. */
const MAX_NESTING = 200;
/** Total characters parsed for one command, nested scripts included. */
const MAX_WORK = 2_000_000;
class Unparsable extends Error {
}
const KEYWORDS = new Set([
    "if", "then", "elif", "else", "fi", "while", "until", "do", "done", "{", "}", "!", "coproc", "esac",
]);
const OPENERS = new Set(["{", "if", "while", "until"]);
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*(?:\[[^\]]*\])?\+?=/;
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "ash", "fish", "rbash"]);
const INTERPRETERS = new Set([
    "node", "nodejs", "deno", "bun", "tsx", "ts-node", "python", "python2", "python3", "perl", "ruby", "php",
    "osascript", "lua", "awk", "gawk", "expect",
]);
const RUNS_A_PROGRAM = /\b(?:system|exec[lv]?[ep]*|execSync|execFile(?:Sync)?|execa(?:Sync|Command)?|spawn(?:Sync|lp?|vp?)?|popen|shell_exec|passthru)\s*\(|\bsubprocess\b|\bcreate_subprocess_|child_process|Bun\.\$|\$`|do (?:shell )?script|%x[[({]|\bqx\b/i;
/** Perl, Ruby and PHP also run programs with backticks and with `system "..."`, expect with `spawn`. Elsewhere a backtick quotes text. */
const SCRIPT_LANGUAGES = new Set(["perl", "ruby", "php", "expect"]);
const RUNS_WITHOUT_PARENTHESES = /`|\b(?:system|exec)\s+["']|\bspawn\s/;
/** `perl -e 'alarm 60; exec @ARGV' mppx <url>`: the code runs its arguments. */
const RUNS_ITS_ARGUMENTS = /\b(?:exec|system|spawn|run|call|Popen|check_)[^\n]*(?:@ARGV|\*ARGV|sys\.argv|process\.argv)/;
/** `$1`, `$@`, `$*`: the arguments of a function or of `sh -c`. */
const ARGUMENTS = /\$(?:[@*0-9]|\{[@*0-9][^}]*\})/;
/** Options that take a value, for commands that run the command after them. */
const PREFIXES = {
    sudo: {
        value: ["-u", "-g", "-h", "-p", "-C", "-r", "-t", "-T", "-U", "-D", "-R", "--user", "--group", "--host",
            "--prompt", "--close-from", "--role", "--type", "--command-timeout", "--other-user", "--chdir", "--chroot"],
        assignments: true,
    },
    doas: { value: ["-u", "-C", "-a"], assignments: true },
    timeout: { value: ["-k", "-s", "--kill-after", "--signal"], operands: 1 },
    gtimeout: { value: ["-k", "-s", "--kill-after", "--signal"], operands: 1 },
    nohup: { value: [] },
    time: { value: ["-f", "-o", "--format", "--output"], assignments: true },
    gtime: { value: ["-f", "-o", "--format", "--output"] },
    nice: { value: ["-n", "--adjustment"] },
    ionice: { value: ["-c", "-n", "--class", "--classdata"] },
    command: { value: [], inert: ["-v", "-V"] },
    exec: { value: ["-a"] },
    builtin: { value: [] },
    noglob: { value: [] },
    nocorrect: { value: [] },
    stdbuf: { value: ["-i", "-o", "-e", "--input", "--output", "--error"] },
    setsid: { value: [] },
    caffeinate: { value: ["-t", "-w"] },
    taskpolicy: { value: ["-d", "-g", "-c", "-t", "-l", "-p"] },
    arch: { value: ["-e", "-d"] },
    unbuffer: { value: [] },
    chronic: { value: [] },
    corepack: { value: [] },
    repeat: { value: [], operands: 1 },
    "xvfb-run": { value: ["-e", "-f", "-n", "-p", "-s", "-w"] },
    "dbus-run-session": { value: ["--config-file", "--dbus-daemon"] },
    "cross-env": { value: [], assignments: true },
    busybox: { value: [] },
};
/** Commands that run a program or a script named somewhere in their arguments. */
const LAUNCHERS = new Set([
    "docker", "podman", "nerdctl", "kubectl", "script", "strace", "ltrace", "dtruss", "flock", "chroot", "su",
    "runuser", "setpriv", "chrt", "taskset", "proxychains", "proxychains4", "torsocks", "dotenv", "dotenvx",
    "direnv", "op", "doppler", "infisical", "aws-vault", "nix", "nix-shell", "mise", "asdf", "volta", "fnm", "nvm",
    "poetry", "pipenv", "conda", "bundle", "tmux", "screen", "entr", "concurrently", "systemd-run",
    "pm2", "firejail", "bwrap", "sandbox-exec", "faketime", "rlwrap", "hyperfine", "retry", "nodemon", "watchexec",
]);
/** Package runners. `plain`: a first word that is not a verb is itself the tool (`npx mppx`, `yarn mppx`). */
const RUNNERS = {
    npx: {
        value: ["-p", "--package", "-w", "--workspace", "--cache", "--registry", "--userconfig", "--prefix",
            "--loglevel", "--node-options"],
        script: ["-c", "--call"], verbs: [], plain: true,
    },
    pnpx: { value: ["-p", "--package"], verbs: [], plain: true },
    bunx: { value: ["-p", "--package"], verbs: [], plain: true },
    uvx: { value: ["--from", "--with", "-p", "--python"], verbs: [], plain: true },
    npm: {
        value: ["-p", "--package", "-w", "--workspace", "--cache", "--registry", "--userconfig", "--prefix",
            "--loglevel"],
        script: ["-c", "--call"], verbs: ["exec", "x"], plain: false,
    },
    pnpm: {
        value: ["-C", "--dir", "-F", "--filter", "--package", "--reporter"],
        verbs: ["dlx", "exec", "run"], plain: true,
    },
    yarn: { value: ["--cwd", "-p", "--package"], verbs: ["dlx", "exec", "run"], plain: true },
    bun: { value: ["--cwd", "-p", "--package", "--filter"], verbs: ["x", "run"], plain: true },
    pipx: { value: ["--spec", "--python"], verbs: ["run"], plain: false },
    uv: { value: ["--with", "--python", "--project", "--directory"], verbs: ["run", "tool", "x"], plain: false },
};
const XARGS_VALUE = new Set([
    "-I", "-J", "-R", "-S", "-n", "-P", "-L", "-s", "-E", "-d", "-a", "--max-args", "--max-procs", "--max-lines",
    "--max-chars", "--delimiter", "--arg-file", "--replace", "--eof",
]);
const PARALLEL_VALUE = new Set([
    "-j", "--jobs", "-n", "-N", "-a", "--arg-file", "-I", "--colsep", "-C", "-S", "--sshlogin", "--timeout",
    "--delay", "--joblog", "--retries", "--results", "-d", "--delimiter", "-L", "-X", "--tmpdir",
]);
const SSH_VALUE = new Set("bcDEeFIiJLlmOopQRSWwB".split("").map((letter) => `-${letter}`));
const SHELL_VALUE = new Set(["--rcfile", "--init-file"]);
const ENV_VALUE = new Set(["-u", "-C", "-P", "--unset", "--chdir"]);
/** Commands whose words become the value of a variable. */
const DECLARES = new Set(["export", "declare", "typeset", "local", "readonly", "set", "for", "select", "alias"]);
/** A word that is one variable and nothing else. */
const VARIABLE = /^\$\{?([A-Za-z_]\w*)\}?$/;
/** A placeholder that parses as a run-time value. */
const RUNTIME = "$__vet402_runtime__";
/** Longest evaluation of one command, in commands started. Launchers and prefixes can nest without new text. */
const MAX_STEPS = 20_000;
/** `-Eu` and `-rn`: a cluster of switches that ends with an option whose value is the next word. */
function clusterTakesNext(option, value) {
    if (!/^-[A-Za-z0]{2,6}$/.test(option))
        return false;
    const letters = option.slice(1).split("");
    const last = letters.pop();
    return value.has(`-${last}`) && !letters.some((letter) => value.has(`-${letter}`));
}
const takesNext = (option, value) => value.has(option) || clusterTakesNext(option, value);
const runtimeWord = () => ({ v: RUNTIME, dyn: true, quoted: false });
function basename(text) {
    return text.slice(Math.max(text.lastIndexOf("/"), text.lastIndexOf("\\")) + 1).replace(/\.(?:cmd|exe|ps1)$/i, "");
}
/** Homebrew installs the GNU tools with a `g` in front. */
const gnuName = (name) => (/^g(?:env|xargs|nice|nohup|stdbuf|time|find|timeout)$/.test(name) ? name.slice(1) : name);
/** `npm:mppx@1.2.3`, `paycli@npm:@stripe/link-cli`, and `./node_modules/.bin/mppx` are `mppx`. */
function toolName(text) {
    const spec = text.replace(/^npm:/, "");
    const alias = /^(?:@[^/]+\/)?[^@]+@npm:(.+)$/.exec(spec);
    const target = alias ? alias[1] : spec;
    if (target.startsWith("@")) {
        const slash = target.indexOf("/");
        if (slash < 0)
            return target;
        const versionAt = target.indexOf("@", slash);
        return versionAt > slash ? target.slice(0, versionAt) : target;
    }
    return basename(target).replace(/(?!^)@.*$/, "");
}
/** Last `node_modules/…` segment whose name is a known payment CLI (`pnpm` nests packages). */
function cliFromNodeModulesPath(path, clis) {
    const re = /(?:^|\/)node_modules\/(?:\.bin\/|@[^/]+\/)?([^/@]+)/g;
    let matched;
    for (let hit = re.exec(path); hit; hit = re.exec(path)) {
        if (clis.includes(hit[1]))
            matched = hit[1];
    }
    return matched;
}
function shellQuote(word) {
    return word.dyn ? `"${word.v.replace(/"/g, '\\"')}"` : `'${word.v.replace(/'/g, "'\\''")}'`;
}
const plainText = (list) => list.map((word) => word.v).join(" ");
const quotedText = (list) => list.map(shellQuote).join(" ");
/** State shared by one command and every script inside it. */
class Scan {
    clis;
    rows = [];
    /** Source of every value given to a variable, an alias or a loop. */
    values = [];
    /** The same by name, without the name: what `NAME=value` gave each variable. */
    given = new Map();
    /** Above 0 after a command that is not known: `$DOCKER exec $NAME $X` may take `$NAME` for a container. */
    guessed = 0;
    /** Scripts written by this command: file name to text. */
    files = new Map();
    work = 0;
    steps = 0;
    /** Functions (and `sh -c` scripts) that run their arguments as a command. */
    runsArguments = new Set();
    inlineScripts = 0;
    constructor(clis) {
        this.clis = clis;
    }
    /** The payment CLI that the text names, or null. */
    names(text) {
        return this.allNames(text)[0] ?? null;
    }
    /** Every payment CLI that the text names. */
    allNames(text, args = "") {
        return this.clis.filter((cli) => {
            const name = cli.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            const found = new RegExp(`(?<![\\w.]|\\w-)${name}(?![\\w-])`, "i").exec(text);
            // "tempo" is also an everyday word. Only `tempo ... request` pays.
            if (found && (cli !== "tempo" || /\brequest\b/.test(`${text} ${args}`)))
                return true;
            return false;
        });
    }
    unreadable(cli, method = "GET") {
        this.rows.push({ cli, url: null, method });
    }
    /** True when evaluating the command costs more than it may. The caller reports what is left as unreadable. */
    get exhausted() {
        return this.work > MAX_WORK || this.steps > MAX_STEPS;
    }
    /** The value of `$NAME` when the script gives it exactly one. */
    onlyValue(word) {
        const name = word.dyn ? VARIABLE.exec(word.v)?.[1] : undefined;
        const values = name === undefined ? undefined : this.given.get(name);
        return values?.size === 1 ? [...values][0] : undefined;
    }
    /**
     * `P=tempo; $P $Q <url>`: a payment CLI in a variable, and a subcommand in another one, so it may be the one
     * that pays. The value of `$Q` is never put in: it may differ when the command runs (`unset`, `sh -c`, `( )`).
     * It only keeps `Q=wallet; $P $Q list` from being reported.
     */
    maybePays(name, word, args) {
        const first = args.find((arg) => !arg.v.startsWith("-"));
        if (!first?.dyn)
            return false;
        const only = this.onlyValue(first);
        if (only !== undefined && only !== "request" && /^[\w-]+$/.test(only))
            return false;
        const values = this.given.get(name);
        if (!values)
            return this.names(`${word.v} request`) !== null;
        return [...values].some((value) => this.startsTempo(value));
    }
    /**
     * The value is a command line that ends where a subcommand of tempo follows: `tempo`, `npx -y tempo`,
     * `$(command -v tempo)`. `kubectl -n tempo`, `python3 tempo.py` and `~/tempo/bin/tool` only contain the word.
     */
    startsTempo(value) {
        this.work += value.length;
        if (this.exhausted || !this.clis.includes("tempo") || !/tempo/i.test(value))
            return false;
        const text = value.replace(/^\(([^()]*)\)$/, "$1").trim()
            .replace(/^(?:\$\(|`)\s*(?:which|command -v|type -[pP]|whence(?: -p)?)\s+([\w-]+)(?:[^\w()`-][^()`]*)?[)`]$/, "$1");
        if (/^(?:\$\(|`)/.test(text))
            return /\/tempo$/i.test(text);
        const list = text.split(/\s+/);
        if (LAUNCHERS.has(toolName(list[0])))
            return false;
        if (list.every((part) => this.clis.includes(toolName(part))))
            return true;
        const probe = new Scan(this.clis);
        probe.script(`${text} request "${RUNTIME}"`, MAX_DEPTH - 4);
        this.work += probe.work;
        return probe.rows.some((row) => row.cli === "tempo");
    }
    /** The command name is computed. Report each payment CLI that it may be. */
    unknownCommand(word, args, command) {
        const name = VARIABLE.exec(word.v)?.[1];
        const variable = name !== undefined;
        const tail = `${plainText(args)}${variable && !this.guessed && this.maybePays(name, word, args) ? " request" : ""}`;
        let here = this.allNames(word.v, tail);
        // `"$@"` in a function: the calls of the function tell what runs.
        const argument = command.fn !== undefined && ARGUMENTS.test(word.v);
        const own = (here.length && !variable) || argument ? "" : this.valuesOf(word.v);
        // `$TEMPO` is what the script gave it. Only without that does its own name count.
        if (variable && this.allNames(own, tail).length)
            here = [];
        if (argument || (command.fn !== undefined && ARGUMENTS.test(own)))
            this.runsArguments.add(command.fn);
        const named = here.length ? here : this.allNames(own, tail);
        // `for c in mppx awal; do $c --version; done`
        if (named.length && args.some((arg) => /^--(?:help|version)$/.test(arg.v)))
            return true;
        const plain = own.replace(/^[^=\n]*=/gm, "").split(/\s+/).filter(Boolean);
        const only = plain.length > 0 && plain.every((text) => this.clis.includes(toolName(text)));
        for (const cli of named) {
            if (only)
                this.pay(cli, args, command);
            else
                this.unreadable(cli);
        }
        return named.length > 0;
    }
    /**
     * The values given to the variable that the word names. All values when the word is not one variable or
     * when its value is computed; nothing when the script never sets it (`$EDITOR`).
     */
    valuesOf(word) {
        const name = VARIABLE.exec(word)?.[1];
        this.work += this.values.length;
        if (name === undefined)
            return this.allValues();
        const own = this.values.filter((value) => value.startsWith(name) && /^(?:\[[^\]]*\])?\+?=/.test(value.slice(name.length)));
        const text = own.join("\n");
        return /[$`]/.test(text) && !this.allNames(text, "request").length ? this.allValues() : text;
    }
    allValues() {
        const text = this.values.join("\n");
        this.work += text.length;
        return text;
    }
    /** Parse and evaluate a script. What cannot be parsed but names a payment CLI is reported as unreadable. */
    script(text, depth, fn) {
        this.work += text.length;
        const named = this.names(text);
        if (depth > MAX_DEPTH || this.exhausted) {
            if (named)
                this.unreadable(named);
            return;
        }
        const parser = new Parser(text, 0, fn);
        let failed = false;
        try {
            parser.program();
        }
        catch (error) {
            if (!(error instanceof Unparsable))
                throw error;
            failed = true;
        }
        // No spread: a long script has more values than a call may have arguments.
        for (const value of parser.values) {
            this.values.push(value);
            const at = value.search(/\W/);
            if (at < 1)
                continue;
            const known = this.given.get(value.slice(0, at));
            // `Q+=x` and `Q[1]=x` leave `=x` and `1]=x` here, which no comparison takes for a word.
            const text = value.slice(at + 1);
            if (known)
                known.add(text);
            else
                this.given.set(value.slice(0, at), new Set([text]));
        }
        for (const command of parser.commands)
            this.command(command, depth);
        if (failed && named)
            for (const cli of this.allNames(text))
                this.unreadable(cli);
    }
    command(command, depth) {
        const words = command.words;
        let start = 0;
        while (start < words.length && ASSIGNMENT.test(words[start].v))
            start += 1;
        const rest = words.slice(start);
        this.recordFile(command, rest);
        if (rest.length)
            this.run(rest, command, depth);
    }
    /**
     * The name under which a script file is remembered: its last path part, because the script may be run from
     * another directory. `$F` is looked up; a name that stays computed is kept as it is written.
     */
    fileKey(word) {
        let text = word.v;
        const name = VARIABLE.exec(text)?.[1];
        if (name !== undefined) {
            const own = this.valuesOf(text).split("\n");
            text = own.length === 1 && own[0].startsWith(`${name}=`) ? own[0].slice(name.length + 1) : `$${name}`;
        }
        return text.slice(text.lastIndexOf("/") + 1) || text;
    }
    written(word) {
        return this.files.size ? this.files.get(this.fileKey(word)) : undefined;
    }
    /** Remember `cat > pay.sh <<EOF`, `tee pay.sh <<EOF`, `echo ... > pay.sh` and `{ ...; } > pay.sh`. */
    recordFile(command, words) {
        const name = words.length ? basename(words[0].v) : "";
        const plain = words.slice(1).filter((w) => !w.v.startsWith("-"));
        if ((name === "cp" || name === "mv" || name === "install") && plain.length > 1) {
            const text = this.written(plain.at(-2));
            if (text !== undefined)
                this.files.set(this.fileKey(plain.at(-1)), text);
            return;
        }
        const targets = [...command.writes];
        if (name === "tee")
            targets.push(...plain);
        if (!targets.length)
            return;
        let text = this.output(command) ?? (name === "tee" ? (this.input(command) ?? undefined) : undefined);
        if (text === undefined) {
            // The text is computed. When it names a payment CLI, running the file is a payment to an unknown seller.
            const source = command.source ?? `${plainText(words)}\n${command.fromText ?? ""}\n${command.stdin ?? ""}`;
            this.work += source.length;
            text = this.allNames(source).map((cli) => `${cli}${cli === "tempo" ? " request" : ""} "${RUNTIME}"`).join("\n");
            if (!text)
                return;
        }
        for (const target of targets) {
            const key = this.fileKey(target);
            this.files.set(key, `${this.files.get(key) ?? ""}\n${text}`);
        }
    }
    /** What a command prints, when the command line alone decides it. */
    output(command) {
        const [first, ...args] = command.words;
        if (!first)
            return undefined;
        const name = basename(first.v);
        if (name === "cat" && args.every((w) => w.v === "-"))
            return command.stdin ?? this.input(command) ?? undefined;
        if (name !== "echo" && name !== "printf")
            return undefined;
        let list = args;
        while (name === "echo" && list.length && /^-[neE]+$/.test(list[0].v))
            list = list.slice(1);
        if (name === "printf") {
            if (list[0]?.v === "--")
                list = list.slice(1);
            const format = list[0]?.v ?? "";
            if (/%(?!s|%)/.test(format))
                return undefined;
            // The format is used again until every argument is printed.
            let text = "";
            let next = 1;
            do {
                const from = next;
                text += format.replace(/%[s%]/g, (m) => (m === "%%" ? "%" : (list[next++]?.v ?? "")));
                if (next === from)
                    break;
            } while (next < list.length);
            return text.replace(/\\n/g, "\n");
        }
        const text = plainText(list);
        // bash prints `\n` as it is, zsh and dash print a line break. Read it both ways.
        return text.includes("\\n") ? `${text}\n${text.replace(/\\n/g, "\n")}` : text;
    }
    /** Text on standard input: a string, null when a payment CLI is named but the text is computed. */
    input(command) {
        if (command.stdin !== undefined)
            return command.stdin;
        if (!command.from && command.fromText === undefined)
            return undefined;
        const text = command.from ? this.output(command.from) : undefined;
        if (text !== undefined)
            return text;
        this.work += command.fromText?.length ?? 0;
        return this.names(command.fromText ?? "") ? null : undefined;
    }
    /** Evaluate `words` as a command. `command` carries its standard input. */
    run(words, command, depth) {
        const [head, ...args] = words;
        if (!head)
            return;
        this.steps += 1;
        if (this.exhausted)
            return;
        // zsh: `repeat 3 { mppx <url> }`
        if (head.v === "{" && !head.quoted)
            return this.run(args, command, depth + 1);
        if (depth > MAX_DEPTH) {
            const named = this.names(plainText(words));
            if (named)
                this.unreadable(named);
            return;
        }
        const name = gnuName(toolName(head.v));
        // File names ignore case on macOS and Windows.
        const cli = this.clis.find((c) => c.toLowerCase() === name.toLowerCase());
        if (cli)
            return this.pay(cli, args, command);
        const alias = Object.prototype.hasOwnProperty.call(CLI_ALIASES, name) ? CLI_ALIASES[name] : undefined;
        if (alias && this.clis.includes(alias[0])) {
            const extra = alias.slice(1).map((v) => ({ v, dyn: false, quoted: false }));
            return this.pay(alias[0], [...extra, ...args], command);
        }
        if (head.dyn) {
            const script = this.written(head);
            if (script !== undefined)
                return this.script(script, depth + 1);
            if (this.unknownCommand(head, args, command))
                return;
            // `$PYTHON - <<EOF`, `$TSX pay.mts`
            const before = this.rows.length;
            this.interpreter("", args, command, depth);
            if (this.rows.length > before)
                return;
            // `$SUDO x402-proxy ...`, `$TIMEOUT -k 5 60 x402-proxy ...`: the variable may hold a prefix or nothing.
            let rest = args;
            while (rest.length && /^(?:-.*|\d+(?:\.\d+)?[smhd]?)$/.test(rest[0].v))
                rest = rest.slice(1);
            while (rest.length && ASSIGNMENT.test(rest[0].v))
                rest = rest.slice(1);
            this.guessed += 1;
            this.run(rest, command, depth + 1);
            this.guessed -= 1;
            return;
        }
        const prefix = Object.prototype.hasOwnProperty.call(PREFIXES, name) ? PREFIXES[name] : undefined;
        if (prefix)
            return this.prefixed(prefix, args, command, depth);
        if (name === "env")
            return this.env(args, command, depth);
        if (name === "watch") {
            const rest = this.skip(args, new Set(["-n", "--interval"]));
            return this.script(plainText(rest), depth + 1);
        }
        if (name === "eval")
            return this.evaluate(args, command, depth);
        if (name === "trap") {
            if (args[0] && !args[0].v.startsWith("-"))
                this.evaluate(args.slice(0, 1), command, depth);
            return;
        }
        if (name === "alias") {
            for (const word of args) {
                const at = word.v.indexOf("=");
                if (at > 0)
                    this.script(word.v.slice(at + 1), depth + 1);
            }
            return;
        }
        if (SHELLS.has(name) || name === "source" || name === ".")
            return this.shell(name, args, command, depth);
        if (Object.prototype.hasOwnProperty.call(RUNNERS, name) && this.runner(RUNNERS[name], args, command, depth))
            return;
        if (INTERPRETERS.has(name))
            return this.interpreter(name, args, command, depth);
        if (name === "xargs")
            return this.xargs(args, depth);
        if (name === "at" || name === "batch")
            return this.shell("sh", [], command, depth);
        if (name === "crontab" || name === "make") {
            const reads = args.some((word) => word.v === "-" || word.v === "-f-");
            const named = reads ? this.names(this.input(command) ?? "") : null;
            if (named)
                this.unreadable(named);
            return;
        }
        if (name === "parallel")
            return this.parallel(args, depth);
        if (name === "find" || name === "fd" || name === "fdfind")
            return this.find(args, depth);
        if (name === "ssh") {
            let rest = this.skip(args, SSH_VALUE).slice(1);
            if (rest[0]?.v === "--")
                rest = rest.slice(1);
            const text = rest.length ? null : this.input(command);
            if (typeof text === "string")
                return this.script(text, depth + 1);
            // `ssh host bash <<EOF`: the remote shell reads this command's standard input.
            if (rest[0] && SHELLS.has(toolName(rest[0].v)))
                return this.run(rest, command, depth + 1);
            if (rest.length)
                this.script(plainText(rest), depth + 1);
            return;
        }
        if (/^(?:cmd|pwsh|powershell)$/i.test(name)) {
            const at = args.findIndex((word) => /^(?:\/c|\/k|-c|-command)$/i.test(word.v));
            if (at >= 0)
                this.script(plainText(args.slice(at + 1)), depth + 1);
            return;
        }
        if (LAUNCHERS.has(name))
            return this.launcher(args, command, depth);
        // A function that runs its arguments: `retry 3 mppx <url>`, `try "mppx <url>"`.
        if (this.runsArguments.has(name))
            return this.launcher(args, command, depth, true);
        const written = head.v.includes("/") ? this.written(head) : undefined;
        if (written !== undefined)
            return this.script(written, depth + 1);
        this.afterDashes(args, command, depth);
    }
    /**
     * `./with-env.sh -- mppx <url>`, `npm run with-env -- mppx <url>`: a program that is not known here often runs
     * the command after `--`. `git log -- mppx` does not, so a payment CLI counts only with what it pays.
     */
    afterDashes(args, command, depth) {
        const rest = args.slice(args.findIndex((word) => word.v === "--") + 1);
        if (!rest.length || rest.length === args.length)
            return;
        const name = gnuName(toolName(rest[0].v));
        const known = this.clis.includes(name) ? paysSomething(name, rest.slice(1)) :
            SHELLS.has(name) || name === "env" ||
                Object.prototype.hasOwnProperty.call(CLI_ALIASES, name) ||
                Object.prototype.hasOwnProperty.call(PREFIXES, name) ||
                Object.prototype.hasOwnProperty.call(RUNNERS, name);
        if (known)
            this.run(rest, command, depth + 1);
    }
    /** Drop leading options. `value` lists the ones that take a separate value. */
    skip(args, value) {
        let i = 0;
        while (i < args.length) {
            const v = args[i].v;
            if (v === "--")
                return args.slice(i + 1);
            if (!/^[-+]./.test(v))
                break;
            i += takesNext(v, value) ? 2 : 1;
        }
        return args.slice(i);
    }
    prefixed(prefix, args, command, depth) {
        for (const word of args) {
            if (!word.v.startsWith("-"))
                break;
            if (prefix.inert?.includes(word.v))
                return;
        }
        let rest = this.skip(args, new Set(prefix.value)).slice(prefix.operands ?? 0);
        if (prefix.assignments)
            while (rest.length && ASSIGNMENT.test(rest[0].v))
                rest = rest.slice(1);
        this.run(rest, command, depth + 1);
    }
    env(args, command, depth) {
        let i = 0;
        while (i < args.length) {
            const v = args[i].v;
            const split = /^(?:-[iv0]*S|--split-string(?:=|$))([^]*)$/.exec(v);
            if (split) {
                const inline = split[1] !== "";
                const text = inline ? split[1] : (args[i + 1]?.v ?? "");
                return this.script(`env ${text} ${quotedText(args.slice(i + (inline ? 1 : 2)))}`, depth + 1);
            }
            if (takesNext(v, ENV_VALUE))
                i += 2;
            else if (v.startsWith("-") || ASSIGNMENT.test(v))
                i += 1;
            else
                break;
        }
        this.run(args.slice(i), command, depth + 1);
    }
    /** Text that a shell parses again. A variable in it may hold a whole command. */
    evaluate(args, command, depth, fn) {
        const text = plainText(args);
        if (command.fn !== undefined && args.some((word) => word.dyn) && ARGUMENTS.test(text))
            this.runsArguments.add(command.fn);
        this.script(text, depth + 1, fn);
    }
    shell(name, args, command, depth) {
        let i = 0;
        let inline = false;
        const sourcing = name === "source" || name === ".";
        while (!sourcing && i < args.length) {
            const v = args[i].v;
            if (v === "--" || v === "-") {
                i += 1;
                break;
            }
            if (!/^[-+]./.test(v))
                break;
            i += 1;
            if (/^--/.test(v))
                i += SHELL_VALUE.has(v) ? 1 : 0;
            else {
                // `-euo pipefail -c`: every `o` or `O` in a cluster takes one more word.
                i += v.replace(/[^oO]/g, "").length;
                if (v.startsWith("-") && v.includes("c"))
                    inline = true;
                else if (v === "-s")
                    break;
            }
        }
        if (inline) {
            if (!args[i])
                return;
            const label = `\0${(this.inlineScripts += 1)}`;
            this.evaluate(args.slice(i, i + 1), command, depth, label);
            // `sh -c '"$@"' sh mppx <url>`
            if (this.runsArguments.has(label))
                this.launcher(args.slice(i + 1), command, depth, true);
            return;
        }
        const file = args[i - 1]?.v === "-s" ? undefined : args[i];
        if (file && file.v !== "/dev/stdin") {
            const written = this.written(file);
            if (written !== undefined)
                return this.script(written, depth + 1);
            const named = file.dyn ? this.names(file.v) : null;
            if (named)
                this.unreadable(named);
            return;
        }
        const text = this.input(command);
        if (typeof text === "string")
            return this.script(text, depth + 1);
        if (text === null)
            for (const cli of this.allNames(command.fromText ?? ""))
                this.unreadable(cli);
    }
    /** Returns false when the runner was asked for something other than running a tool. */
    runner(runner, args, command, depth) {
        let i = 0;
        let verb = runner.plain;
        const value = new Set(runner.value);
        while (i < args.length) {
            const v = args[i].v;
            const equals = v.indexOf("=");
            if (runner.script && (runner.script.includes(v) || (equals > 0 && runner.script.includes(v.slice(0, equals))))) {
                this.script(equals > 0 ? v.slice(equals + 1) : (args[i + 1]?.v ?? ""), depth + 1);
                return true;
            }
            if (v === "--")
                i += 1;
            else if (/^-./.test(v))
                i += takesNext(v, value) ? 2 : 1;
            else if (runner.verbs.includes(v)) {
                verb = true;
                i += 1;
                // The word after the verb is the tool, also when it is spelled like a verb.
                while (i < args.length && /^-./.test(args[i].v)) {
                    if (runner.script?.includes(args[i].v))
                        break;
                    i += takesNext(args[i].v, value) ? 2 : 1;
                }
                if (runner.script?.includes(args[i]?.v ?? ""))
                    continue;
                if (args[i]?.v === "run" && v === "tool")
                    i += 1;
                break;
            }
            else
                break;
        }
        if (!verb) {
            this.afterDashes(args, command, depth);
            return true;
        }
        const tool = args[i];
        if (!tool)
            return true;
        if (tool.dyn) {
            this.unknownCommand(tool, args.slice(i + 1), command);
            return true;
        }
        // `bun server.ts` and `uv run python -c ...` are handled as commands of their own.
        this.run([{ ...tool, v: toolName(tool.v) }, ...args.slice(i + 1)], command, depth + 1);
        return true;
    }
    interpreter(name, args, command, depth) {
        // `deno run -A npm:x402-proxy <url>`
        const remote = args.findIndex((word) => /^npm:/.test(word.v));
        if (remote >= 0)
            return this.run(args.slice(remote), command, depth + 1);
        // `python3 slot.py run -- mppx <url>`
        const dashes = args.findIndex((word) => word.v === "--");
        if (dashes >= 0)
            this.run(args.slice(dashes + 1), command, depth + 1);
        const inline = args.findIndex((word) => RUNS_ITS_ARGUMENTS.test(word.v));
        if (inline >= 0) {
            let rest = args.slice(inline + 1);
            while (rest.length && /^(?:--|\d+(?:\.\d+)?)$/.test(rest[0].v))
                rest = rest.slice(1);
            this.run(rest, command, depth + 1);
        }
        const file = args.find((word) => !word.v.startsWith("-"));
        const inside = file ? cliFromNodeModulesPath(file.v, this.clis) : undefined;
        if (file && inside) {
            return this.run([{ ...file, v: inside }, ...args.slice(args.indexOf(file) + 1)], command, depth + 1);
        }
        // `node "$(which mppx)" <url>`, `node "$(npm root -g)/mppx/dist/cli.js" <url>`
        if (file?.dyn && /\b(?:which|command -v|npm root|npm prefix)\b|node_modules/.test(file.v)) {
            const named = this.names(file.v);
            if (named)
                return this.unreadable(named);
        }
        const code = [
            ...args.filter((word) => /\s|[('"`]/.test(word.v)).map((word) => word.v),
            // Any argument may be the script: `node --import tsx pay.mjs`, `python3 -W ignore pay.py`.
            ...args.map((word) => this.written(word) ?? ""),
            this.input(command) ?? "",
        ];
        for (const text of code) {
            const runs = RUNS_A_PROGRAM.test(text) || (SCRIPT_LANGUAGES.has(name) && RUNS_WITHOUT_PARENTHESES.test(text));
            const named = runs ? this.names(text) : null;
            if (named)
                return this.unreadable(named);
        }
    }
    xargs(args, depth) {
        let replace = null;
        let i = 0;
        while (i < args.length && /^-./.test(args[i].v)) {
            const v = args[i].v;
            if (v === "--") {
                i += 1;
                break;
            }
            if (v === "-I" || v === "-J" || v === "--replace" || (/[IJ]$/.test(v) && clusterTakesNext(v, XARGS_VALUE))) {
                replace = args[i + 1]?.v ?? "{}";
            }
            else if (/^-I./.test(v))
                replace = v.slice(2);
            else if (v === "-i" || v.startsWith("--replace="))
                replace = v.slice(10) || "{}";
            i += takesNext(v, XARGS_VALUE) ? 2 : 1;
        }
        this.fed(args.slice(i), replace, depth);
    }
    /** Run a command that receives run-time arguments, at `replace` or at its end. */
    fed(list, replace, depth) {
        if (!list.length)
            return;
        const words = replace
            ? list.map((w) => (w.v.includes(replace) ? { ...w, v: w.v.split(replace).join(RUNTIME), dyn: true } : w))
            : [...list, runtimeWord()];
        this.run(words, { words, writes: [] }, depth + 1);
    }
    parallel(args, depth) {
        const rest = this.skip(args, PARALLEL_VALUE);
        const at = rest.findIndex((word) => /^:::/.test(word.v));
        const template = at < 0 ? rest : rest.slice(0, at);
        if (template.length) {
            const text = plainText(template);
            const fed = /\{[^{}]*\}/.test(text) ? text.replace(/\{[^{},]*\}/g, RUNTIME) : `${text} ${RUNTIME}`;
            return this.script(fed, depth + 1);
        }
        for (const word of rest.slice(at + 1))
            if (!/^:::/.test(word.v))
                this.script(word.v, depth + 1);
    }
    find(args, depth) {
        for (let i = 0; i < args.length; i += 1) {
            if (!/^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(args[i].v))
                continue;
            let end = i + 1;
            while (end < args.length && args[end].v !== ";" && !(args[end].v === "+" && args[end - 1].v === "{}"))
                end += 1;
            const list = args.slice(i + 1, end);
            this.fed(list, list.some((word) => word.v.includes("{}")) ? "{}" : "{}\0", depth);
            i = end;
        }
    }
    /**
     * `docker run image x402-proxy <url>`: evaluate from the first word that is a command known here. The name of
     * a payment CLI is often the name of a container, a service or a session, so it counts only with what it pays. `own`: a function
     * of this script that runs its arguments, where the name is always a command.
     */
    launcher(args, command, depth, own = false) {
        for (let i = 0; i < args.length && !this.exhausted; i += 1) {
            const word = args[i];
            const before = this.rows.length;
            this.steps += 1;
            const entry = /^--entrypoint(?:=(.*))?$/.exec(word.v);
            const entrypoint = entry ? toolName(entry[1] ?? args[i + 1]?.v ?? "") : "";
            if (this.clis.includes(entrypoint))
                this.unreadable(entrypoint);
            else if (own && word.dyn && this.unknownCommand(word, args.slice(i + 1), command))
                return;
            else if (/\s/.test(word.v))
                this.script(word.v, depth + 1);
            // The verb of `docker exec` and `kubectl exec`; the container's name follows it.
            else if (word.v !== "exec") {
                const name = gnuName(toolName(word.v));
                const alias = Object.prototype.hasOwnProperty.call(CLI_ALIASES, name);
                const known = this.clis.includes(name) || alias ? own || alias || paysSomething(name, args.slice(i + 1)) :
                    SHELLS.has(name) || name === "env" ||
                        Object.prototype.hasOwnProperty.call(PREFIXES, name) ||
                        Object.prototype.hasOwnProperty.call(RUNNERS, name);
                if (known)
                    this.run(args.slice(i), command, depth + 1);
            }
            if (this.rows.length > before)
                return;
        }
    }
    pay(cli, args, command) {
        const found = readInvocation(cli, args);
        if (found === null) {
            // `x402-proxy <<EOF` with a URL in the text: the CLI does not read it today, a wrapper may.
            if (command.stdin !== undefined && /https?:\/\//i.test(command.stdin) && !args.length)
                this.unreadable(cli);
            return;
        }
        this.rows.push({ cli, ...found });
    }
}
/** The words after a CLI name show a payment: a paying subcommand, or a URL where the CLI takes one. */
function paysSomething(cli, args) {
    const profile = Object.prototype.hasOwnProperty.call(CLI_PROFILES, cli) ? CLI_PROFILES[cli] : undefined;
    const line = ` ${plainText(args.slice(0, 40))} `;
    if (profile && Object.keys(profile.pay).some((sub) => line.includes(` ${sub} `)))
        return true;
    if (profile && !profile.direct)
        return false;
    const target = readFlags(args, profile?.direct?.options ?? CLI_PROFILES.mppx.global, false);
    const first = [...target.positional, ...target.doubtful][0];
    return first !== undefined && /^(?:https?:\/\/|\$|`)/i.test(first.v);
}
const longKey = (name) => name.replace(/-/g, "").toLowerCase();
function readFlags(args, spec, stopAtPositional) {
    const out = {
        positional: [], doubtful: [], method: null, body: false, get: false, head: false, noPay: false,
    };
    const note = (key, value) => {
        if (spec.method.has(key))
            out.method = value;
        if (spec.body.has(key))
            out.body = true;
        if (spec.forceGet.has(key))
            out.get = true;
        if (spec.head.has(key))
            out.head = true;
        if (spec.noPay.has(key))
            out.noPay = true;
    };
    let i = 0;
    for (; i < args.length; i += 1) {
        const word = args[i];
        const v = word.v;
        if (v === "--") {
            if (stopAtPositional)
                break;
            out.positional.push(...args.slice(i + 1));
            i = args.length;
            break;
        }
        // A word such as "$OPTS" is not known to be an option.
        if (!/^-[^\s]/.test(v)) {
            if (stopAtPositional)
                break;
            out.positional.push(word);
            continue;
        }
        if (v.startsWith("--")) {
            const equals = v.indexOf("=");
            const key = longKey(equals < 0 ? v.slice(2) : v.slice(2, equals));
            if (equals >= 0) {
                note(key, { ...word, v: v.slice(equals + 1) });
                if (!spec.value.has(key) && !spec.flag.has(key))
                    out.doubtful.push({ ...word, v: v.slice(equals + 1) });
            }
            else if (spec.value.has(key)) {
                i += 1;
                note(key, args[i] ?? null);
            }
            else {
                note(key, null);
                if (!spec.flag.has(key) && args[i + 1] && !args[i + 1].v.startsWith("-")) {
                    i += 1;
                    out.doubtful.push(args[i]);
                }
            }
            continue;
        }
        for (let at = 1; at < v.length; at += 1) {
            const key = v[at];
            if (spec.value.has(key)) {
                const inline = v.slice(at + 1).replace(/^=/, "");
                if (inline)
                    note(key, { ...word, v: inline });
                else {
                    i += 1;
                    note(key, args[i] ?? null);
                }
                break;
            }
            note(key, null);
            if (spec.flag.has(key))
                continue;
            if (at === v.length - 1 && args[i + 1] && !args[i + 1].v.startsWith("-")) {
                i += 1;
                out.doubtful.push(args[i]);
            }
            break;
        }
    }
    return { ...out, used: i };
}
/**
 * Options may stand between the words of a subcommand: `link-cli mpp --format json pay <url>` pays.
 * Moves them behind the subcommand. Other calls come back as they were.
 */
function joinSubcommand(rest, profile) {
    const keys = Object.keys(profile.pay);
    const words = rest.slice(0, 1);
    const between = [];
    let tail = rest.slice(1);
    const name = () => words.map((word) => word.v).join(" ");
    const continues = (word) => {
        if (!word)
            return false;
        const next = `${name()} ${word.v}`;
        return keys.some((key) => key === next || key.startsWith(`${next} `));
    };
    while (keys.some((key) => key.startsWith(`${name()} `))) {
        while (tail[0]?.v.startsWith("-")) {
            const flags = readFlags(tail.slice(0, 2), profile.global, true);
            let used = Math.max(1, flags.used);
            // The word after an unknown option is its value, or already the subcommand.
            if (flags.doubtful.length)
                used = !continues(tail[1]) && continues(tail[2]) ? 2 : 1;
            between.push(...tail.slice(0, used));
            tail = tail.slice(used);
        }
        if (!tail[0])
            return rest;
        words.push(tail[0]);
        tail = tail.slice(1);
        if (keys.includes(name()))
            break;
    }
    const known = keys.includes(name()) || profile.noPay.has(name());
    return between.length && known ? [...words, ...between, ...tail] : rest;
}
/** The paid URL and method of one CLI call, or null when the call pays nobody. */
function readInvocation(cli, args) {
    const profile = Object.prototype.hasOwnProperty.call(CLI_PROFILES, cli) ? CLI_PROFILES[cli] : undefined;
    if (!profile) {
        const urls = args.filter((word) => word.dyn || readUrl(word) !== null);
        return { url: urls.length === 1 ? readUrl(urls[0]) : null, method: "GET" };
    }
    const lead = readFlags(args, profile.global, true);
    if (profile.subcommandFirst && lead.used > 0 && !/^(?:-c|--config-dir(?:=.*)?|--debug)$/.test(args[0].v)) {
        return readForm(profile.direct, args);
    }
    let rest = args.slice(lead.used);
    while (rest[0]?.v === "--")
        rest = rest.slice(1);
    const first = rest[0];
    if (!first)
        return lead.positional.length || lead.doubtful.length ? readForm(profile.direct, args) : null;
    if (first.dyn && !readUrl(first))
        return lead.noPay ? null : { url: null, method: "GET" };
    rest = joinSubcommand(rest, profile);
    const second = rest[1];
    const third = rest[2];
    const pair = second ? `${first.v} ${second.v}` : "";
    const triple = second && third ? `${first.v} ${second.v} ${third.v}` : "";
    for (const [key, used] of [[triple, 3], [pair, 2], [first.v, 1]]) {
        if (!key)
            continue;
        const form = Object.prototype.hasOwnProperty.call(profile.pay, key) ? profile.pay[key] : undefined;
        if (form) {
            // Options before the subcommand count too (`tempo -X POST request <url>`).
            const reading = readForm(form, [...args.slice(0, lead.used), ...rest.slice(used)]);
            return lead.noPay ? null : reading;
        }
        if (profile.noPay.has(key)) {
            if (rest.slice(used).some((word) => word.dyn) &&
                Object.keys(profile.pay).some((pay) => pay.startsWith(`${key} `))) {
                return { url: null, method: "GET" };
            }
            return null;
        }
    }
    if (lead.noPay)
        return null;
    if (profile.direct)
        return readForm(profile.direct, args);
    // A subcommand that is not in the table: assume that it pays, and that its seller is unknown.
    const flags = readFlags(rest.slice(1), profile.global, false);
    return flags.noPay ? null : { url: null, method: "GET" };
}
function readForm(form, args) {
    if (!form)
        return null;
    const flags = readFlags(args, form.options, false);
    if (flags.noPay)
        return null;
    let method = form.method;
    let methodKnown = true;
    if (flags.method) {
        methodKnown = !flags.method.dyn && /^[A-Za-z]{1,10}$/.test(flags.method.v);
        if (methodKnown)
            method = flags.method.v.toUpperCase();
    }
    else if (flags.head)
        method = "HEAD";
    else if (flags.body && !flags.get && !form.bodyKeepsMethod)
        method = "POST";
    if (form.urlUnknown)
        return { url: null, method };
    let candidates = flags.positional;
    if (flags.doubtful.length) {
        // The value may be the URL, when the unknown option is in fact a flag.
        const alone = candidates.length === 0;
        const doubtful = flags.doubtful.filter((word) => word.dyn || /^https?:\/\//i.test(word.v) || (alone && readUrl(word) !== null));
        candidates = [...candidates, ...doubtful];
        if (!candidates.length)
            return { url: null, method };
    }
    if (!candidates.length)
        return null;
    // The record is per method, so an unknown method makes the answer unknown too.
    const url = candidates.length === 1 && methodKnown ? readUrl(candidates[0]) : null;
    return { url, method };
}
/** The URL that a word names, or null when it is computed at run time or is not an http(s) URL. */
function readUrl(word) {
    if (/[\r\n]/.test(word.v))
        return null;
    const text = word.v.trim();
    // Only the part before the query is looked up, so a query that is computed at run time does not hide the seller.
    const fixed = /^(https?:\/\/[^\s*$`?#\\{}]+)\?/i.exec(text)?.[1];
    if (fixed && (word.dyn || /[\s*$`]/.test(text)))
        return URL.canParse(fixed) ? fixed : null;
    if (word.dyn || !text || /[\s*$`]/.test(text))
        return null;
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
        try {
            const url = new URL(text);
            return (url.protocol === "http:" || url.protocol === "https:") && url.hostname ? text : null;
        }
        catch {
            return null;
        }
    }
    if (/^[-/.~@{]/.test(text))
        return null;
    try {
        const local = /^(?:localhost|[^/]*\.localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(text);
        const url = new URL(`${local ? "http" : "https"}://${text}`);
        // `50` is not a host, although URL reads it as 0.0.0.50.
        if (!local && !/^[^/?#]*(?:\.|\[)/.test(text))
            return null;
        if (!url.hostname)
            return null;
        return `${local ? "http" : "https"}://${text}`;
    }
    catch {
        return null;
    }
}
/** Shell grammar: quotes, expansions, operators, compound commands, here-documents. */
class Parser {
    s;
    nesting;
    fn;
    commands = [];
    values = [];
    i = 0;
    heredocs = [];
    constructor(s, nesting = 0, 
    /** The function whose body is being read. */
    fn) {
        this.s = s;
        this.nesting = nesting;
        this.fn = fn;
    }
    /** Refuse text that is nested too deeply to parse without exhausting the stack. */
    enter() {
        this.nesting += 1;
        if (this.nesting > MAX_NESTING)
            throw new Unparsable();
    }
    program() {
        this.list("");
        if (this.i < this.s.length)
            throw new Unparsable();
    }
    newCommand() {
        return { words: [], writes: [], fn: this.fn };
    }
    /**
     * Read commands until the end of the text, an unmatched `)` (`end` is ")"), or the end of a
     * `case` branch (`end` is "case"). Returns the token that ended the list.
     */
    list(end) {
        this.enter();
        const token = this.commandsUntil(end);
        this.nesting -= 1;
        return token;
    }
    commandsUntil(end) {
        let current = this.newCommand();
        let pipeStart = this.i;
        let compound = false;
        /** Where the open compound commands of this list start, and the function that each one is the body of. */
        const open = [];
        let body;
        const close = () => {
            const start = open.pop();
            if (!start)
                return;
            pipeStart = start.at;
            this.fn = start.outer;
            compound = true;
        };
        const finish = () => {
            if (compound && current.writes.length)
                current.source = this.s.slice(pipeStart, this.i);
            current.fn = this.fn;
            if (current.words.length || current.writes.length || current.stdin !== undefined) {
                this.commands.push(current);
                this.collectValues(current);
            }
        };
        const next = (operator) => {
            finish();
            const previous = current;
            current = this.newCommand();
            if (operator === "|") {
                if (!compound && previous.words.length)
                    current.from = previous;
            }
            else
                pipeStart = this.i;
            compound = false;
            body = undefined;
        };
        for (;;) {
            this.blank();
            const c = this.s[this.i];
            if (c === undefined) {
                finish();
                this.readHeredocs();
                if (end !== "")
                    throw new Unparsable();
                return "";
            }
            const two = this.s.slice(this.i, this.i + 2);
            const three = this.s.slice(this.i, this.i + 3);
            if (c === "\n") {
                this.i += 1;
                next("\n");
                this.readHeredocs();
                pipeStart = this.i;
                continue;
            }
            if (c === ";" || c === "&" || c === "|") {
                if (two === "&>") {
                    this.i += three === "&>>" ? 3 : 2;
                    this.redirect(current);
                    continue;
                }
                const branchEnd = three === ";;&" ? three : two === ";;" || two === ";&" ? two : "";
                if (branchEnd) {
                    if (end !== "case")
                        throw new Unparsable();
                    this.i += branchEnd.length;
                    finish();
                    return ";;";
                }
                const operator = two === "&&" || two === "||" || two === "|&" ? two : c;
                const pipe = operator === "|" || operator === "|&";
                const at = this.i;
                this.i += operator.length;
                if (pipe) {
                    const text = this.s.slice(pipeStart, at);
                    next("|");
                    current.fromText = text;
                }
                else
                    next(operator);
                continue;
            }
            if (c === ")") {
                finish();
                if (end === ")") {
                    this.i += 1;
                    return ")";
                }
                throw new Unparsable();
            }
            if (c === "(") {
                // `time ( ... )`
                if (/^time(?: -p)?$/.test(plainText(current.words)))
                    current.words = [];
                const words = current.words;
                if (words.length === 1 && words[0].v === "for" && two === "((") {
                    // `for ((i = 0; i < 3; i++))`: the commands follow after `do` or `{`.
                    this.i += 1;
                    if (!this.arithmetic(true))
                        throw new Unparsable();
                    current.words = [];
                    continue;
                }
                if (words.length === 0) {
                    this.i += 1;
                    if (two === "((" && this.arithmetic())
                        continue;
                    const outer = this.fn;
                    if (body !== undefined)
                        this.fn = body;
                    this.list(")");
                    this.fn = outer;
                    body = undefined;
                    compound = true;
                    continue;
                }
                // `name() { ...; }`: the body is parsed as the commands that follow.
                const parentheses = /^\(\s*\)/.exec(this.s.slice(this.i, this.i + 64));
                if (words.length === 1 && parentheses) {
                    this.i += parentheses[0].length;
                    body = words[0].v;
                    current.words = [];
                    this.lines();
                    continue;
                }
                throw new Unparsable();
            }
            if ((c === "<" || c === ">") && this.s[this.i + 1] !== "(") {
                this.redirection(current);
                continue;
            }
            const start = this.i;
            const word = this.word();
            if (/^\d+$/.test(word.v) && !word.quoted && /[<>]/.test(this.s[this.i] ?? ""))
                continue;
            if (/^\{\w+\}$/.test(word.v) && !word.quoted && /[<>]/.test(this.s[this.i] ?? ""))
                continue;
            if (current.words.length === 0 && !word.quoted && !word.dyn) {
                if (word.v === "esac" && end === "case") {
                    finish();
                    return "esac";
                }
                if (KEYWORDS.has(word.v)) {
                    if (OPENERS.has(word.v)) {
                        open.push({ at: open.length || compound ? start : pipeStart, outer: this.fn });
                        if (word.v === "{" && body !== undefined)
                            this.fn = body;
                        body = undefined;
                    }
                    else if (word.v === "}" || word.v === "fi" || word.v === "done")
                        close();
                    continue;
                }
                if (word.v === "for" || word.v === "select")
                    open.push({ at: start, outer: this.fn });
                if (word.v === "case") {
                    this.caseCommand();
                    compound = true;
                    continue;
                }
                if (word.v === "function") {
                    this.blank();
                    body = this.word().v;
                    const parentheses = /^\s*\(\s*\)/.exec(this.s.slice(this.i, this.i + 64));
                    if (parentheses)
                        this.i += parentheses[0].length;
                    this.lines();
                    continue;
                }
                if (word.v === "[[") {
                    this.conditional();
                    current.words.push({ v: "[[", dyn: false, quoted: true });
                    continue;
                }
            }
            if (this.i === start)
                throw new Unparsable();
            current.words.push(word);
        }
    }
    /** Blanks and line breaks, between a function's name and its body. */
    lines() {
        this.blank();
        while (this.s[this.i] === "\n") {
            this.i += 1;
            this.blank();
        }
    }
    /** Values that a later `$NAME` may expand to. */
    collectValues(command) {
        const [loop, name] = command.words;
        if (name && !loop.quoted && (loop.v === "for" || loop.v === "select")) {
            this.values.push(`${name.v}=${plainText(command.words.slice(3))}`);
            return;
        }
        let assigning = true;
        const first = command.words.find((word) => !ASSIGNMENT.test(word.v));
        const declares = first !== undefined && !first.dyn && DECLARES.has(first.v);
        for (const word of command.words) {
            if (!ASSIGNMENT.test(word.v))
                assigning = false;
            if (assigning || declares)
                this.values.push(word.v);
        }
    }
    blank() {
        for (;;) {
            const c = this.s[this.i];
            if (c === " " || c === "\t" || c === "\r")
                this.i += 1;
            else if (c === "\\" && this.s[this.i + 1] === "\n")
                this.i += 2;
            else if (c === "#") {
                while (this.i < this.s.length && this.s[this.i] !== "\n")
                    this.i += 1;
            }
            else
                return;
        }
    }
    redirection(command) {
        const rest = this.s.slice(this.i, this.i + 3);
        if (rest === "<<<") {
            this.i += 3;
            this.blank();
            command.stdin = this.word().v;
            return;
        }
        if (rest.startsWith("<<")) {
            this.i += 2;
            const strip = this.s[this.i] === "-";
            if (strip)
                this.i += 1;
            this.blank();
            const delimiter = this.word();
            if (!delimiter.v)
                throw new Unparsable();
            command.stdin = "";
            this.heredocs.push({ delimiter: delimiter.v, strip, literal: delimiter.quoted, command });
            return;
        }
        const operator = /^(?:>>|>\||>&|<&|<>|>|<)/.exec(rest)[0];
        this.i += operator.length;
        this.redirect(operator.startsWith(">") ? command : null);
    }
    redirect(command) {
        this.blank();
        const target = this.word();
        if (command && target.v)
            command.writes.push(target);
    }
    readHeredocs() {
        const pending = this.heredocs;
        this.heredocs = [];
        for (const heredoc of pending) {
            const lines = [];
            while (this.i < this.s.length) {
                const newline = this.s.indexOf("\n", this.i);
                const stop = newline < 0 ? this.s.length : newline;
                let line = this.s.slice(this.i, stop);
                this.i = newline < 0 ? stop : stop + 1;
                if (heredoc.strip)
                    line = line.replace(/^\t+/, "");
                if (line === heredoc.delimiter)
                    break;
                lines.push(line);
            }
            const body = lines.join("\n");
            // Without quotes around the delimiter, `\$P` reaches the command as `$P`.
            // The text stays when its substitutions cannot be parsed.
            heredoc.command.stdin = body;
            heredoc.command.stdin = heredoc.literal ? body : this.substitutions(body);
        }
    }
    /** Evaluate the command substitutions of text that is otherwise data. Returns it without the escapes. */
    substitutions(text) {
        if (!/[$`\\]/.test(text))
            return text;
        const inner = new Parser(text, this.nesting + 1, this.fn);
        const { v } = inner.quotedText("");
        this.adopt(inner);
        return v;
    }
    adopt(inner) {
        for (const command of inner.commands)
            this.commands.push(command);
        for (const value of inner.values)
            this.values.push(value);
    }
    /** `(( ... ))` and `$(( ... ))`, from after the first parenthesis. False when it is a nested subshell. */
    arithmetic(loop = false) {
        let depth = 1;
        for (let at = this.i + 1; at < this.s.length; at += 1) {
            const c = this.s[at];
            if (c === "\n" || c === "'" || c === '"' || (c === ";" && !loop))
                return false;
            if (c === "(")
                depth += 1;
            if (c !== ")")
                continue;
            depth -= 1;
            if (depth > 0)
                continue;
            if (this.s[at + 1] !== ")")
                return false;
            const text = this.s.slice(this.i + 1, at);
            this.i = at + 2;
            this.substitutions(text);
            return true;
        }
        return false;
    }
    conditional() {
        for (;;) {
            this.blank();
            const c = this.s[this.i];
            if (c === undefined)
                throw new Unparsable();
            if (/[\n&|()<>;]/.test(c) && !/^[<>]\(/.test(this.s.slice(this.i, this.i + 2))) {
                this.i += 1;
                continue;
            }
            const word = this.word();
            if (word.v === "]]" && !word.quoted)
                return;
        }
    }
    caseCommand() {
        const spaces = () => {
            this.blank();
            while (this.s[this.i] === "\n") {
                this.i += 1;
                this.blank();
            }
        };
        this.blank();
        this.word();
        spaces();
        if (this.word().v !== "in")
            throw new Unparsable();
        for (;;) {
            spaces();
            if (this.s[this.i] === undefined)
                throw new Unparsable();
            if (this.s[this.i] === "(")
                this.i += 1;
            else if (/^esac(?![\w-])/.test(this.s.slice(this.i, this.i + 5))) {
                this.i += 4;
                return;
            }
            for (;;) {
                spaces();
                const c = this.s[this.i];
                if (c === undefined)
                    throw new Unparsable();
                if (c === ")") {
                    this.i += 1;
                    break;
                }
                const start = this.i;
                if (c === "|")
                    this.i += 1;
                else
                    this.word();
                if (this.i === start)
                    throw new Unparsable();
            }
            if (this.list("case") === "esac")
                return;
        }
    }
    word() {
        const out = { v: "", dyn: false, quoted: false };
        const start = this.i;
        while (this.i < this.s.length) {
            const c = this.s[this.i];
            if (c === "\\") {
                const escaped = this.s[this.i + 1];
                this.i += 2;
                if (escaped === "\n")
                    continue;
                out.v += escaped ?? "\\";
                out.quoted = true;
            }
            else if (c === "'") {
                const close = this.s.indexOf("'", this.i + 1);
                if (close < 0)
                    throw new Unparsable();
                out.v += this.s.slice(this.i + 1, close);
                out.quoted = true;
                this.i = close + 1;
            }
            else if (c === '"') {
                this.i += 1;
                const inner = this.quotedText('"');
                out.v += inner.v;
                out.dyn ||= inner.dyn;
                out.quoted = true;
            }
            else if (c === "$" && this.s[this.i + 1] === "'") {
                this.i += 2;
                out.v += this.ansiText();
                out.quoted = true;
            }
            else if (c === "$" && this.s[this.i + 1] === '"') {
                this.i += 1;
            }
            else if (c === "$" || c === "`") {
                this.expansion(out);
            }
            else if ((c === "<" || c === ">") && this.s[this.i + 1] === "(") {
                const from = this.i;
                this.i += 2;
                this.list(")");
                out.v += this.s.slice(from, this.i);
                out.dyn = true;
            }
            else if (c === "(" && ASSIGNMENT.test(out.v) && out.v.endsWith("=")) {
                const from = this.i;
                this.i += 1;
                this.arrayItems();
                out.v += this.s.slice(from, this.i);
            }
            else if (c === "(" && /[*?]/.test(out.v) && /^\([^()\s;&]+\)/.test(this.s.slice(this.i, this.i + 64))) {
                // zsh: `*.log(N)`, `*(a|b)*`
                const close = this.s.indexOf(")", this.i) + 1;
                out.v += this.s.slice(this.i, close);
                out.dyn = true;
                this.i = close;
            }
            else if (/[\s;&|<>()]/.test(c)) {
                break;
            }
            else {
                out.v += c;
                this.i += 1;
            }
        }
        // An unquoted `{a,b}` or `{1..3}` becomes several words.
        if (/\{[^{}\s]*(?:,|\.\.)[^{}\s]*\}/.test(this.s.slice(start, this.i)) && !out.quoted)
            out.dyn = true;
        return out;
    }
    arrayItems() {
        for (;;) {
            this.blank();
            const c = this.s[this.i];
            if (c === undefined)
                throw new Unparsable();
            if (c === ")") {
                this.i += 1;
                return;
            }
            const start = this.i;
            if (c === "\n")
                this.i += 1;
            else
                this.word();
            if (this.i === start)
                throw new Unparsable();
        }
    }
    /** Text with double-quote rules, up to `close` (or to the end of the text when `close` is empty). */
    quotedText(close) {
        const out = { v: "", dyn: false, quoted: true };
        for (;;) {
            const c = this.s[this.i];
            if (c === undefined) {
                if (close)
                    throw new Unparsable();
                return out;
            }
            if (c === close) {
                this.i += 1;
                return out;
            }
            if (c === "\\") {
                const escaped = this.s[this.i + 1];
                this.i += 2;
                if (escaped === "\n")
                    continue;
                // `\\$P` in a here-document gives `\tempo`, which runs tempo. `\$P` would read as plain text.
                if (!close && escaped === "\\" && /^(?:\$[\w{(@*]|`)/.test(this.s.slice(this.i, this.i + 2)))
                    continue;
                // A here-document keeps the backslash of `\"`.
                const special = close ? '$`"\\' : "$`\\";
                out.v += escaped !== undefined && special.includes(escaped) ? escaped : `\\${escaped ?? ""}`;
            }
            else if (c === "$" || c === "`")
                this.expansion(out);
            else {
                out.v += c;
                this.i += 1;
            }
        }
    }
    ansiText() {
        const simple = {
            n: "\n", t: "\t", r: "\r", a: "\x07", b: "\b", e: "\x1b", E: "\x1b", f: "\f", v: "\v",
        };
        let out = "";
        for (;;) {
            const c = this.s[this.i];
            if (c === undefined)
                throw new Unparsable();
            if (c === "'") {
                this.i += 1;
                return out;
            }
            if (c !== "\\") {
                out += c;
                this.i += 1;
                continue;
            }
            const code = /^\\(?:x([0-9a-fA-F]{1,2})|u([0-9a-fA-F]{1,4})|U([0-9a-fA-F]{1,8})|([0-7]{1,3}))/.exec(this.s.slice(this.i, this.i + 10));
            if (code) {
                const hex = code[1] ?? code[2] ?? code[3];
                const point = hex !== undefined ? parseInt(hex, 16) : parseInt(code[4], 8);
                out += point <= 0x10ffff ? String.fromCodePoint(point) : "";
                this.i += code[0].length;
                continue;
            }
            const escaped = this.s[this.i + 1] ?? "";
            out += simple[escaped] ?? escaped;
            this.i += 2;
        }
    }
    /** `$name`, `${...}`, `$(...)`, `$((...))` and backticks. The source is kept in the word. */
    expansion(out) {
        this.enter();
        this.expand(out);
        this.nesting -= 1;
    }
    expand(out) {
        const from = this.i;
        if (this.s[this.i] === "`") {
            let text = "";
            this.i += 1;
            for (;;) {
                const c = this.s[this.i];
                if (c === undefined)
                    throw new Unparsable();
                this.i += 1;
                if (c === "`")
                    break;
                if (c === "\\" && /[`\\$]/.test(this.s[this.i] ?? "")) {
                    text += this.s[this.i];
                    this.i += 1;
                }
                else
                    text += c;
            }
            const inner = new Parser(text, this.nesting + 1, this.fn);
            try {
                inner.program();
            }
            finally {
                this.adopt(inner);
            }
        }
        else if (this.s[this.i + 1] === "(") {
            this.i += 2;
            if (!(this.s[this.i] === "(" && this.arithmetic()))
                this.list(")");
        }
        else if (this.s[this.i + 1] === "{") {
            this.i += 2;
            this.braces();
        }
        else {
            const name = /^\$(?:[A-Za-z_]\w*|[0-9@*#?$!-])/.exec(this.s.slice(this.i, this.i + 256));
            if (!name) {
                out.v += "$";
                this.i += 1;
                return;
            }
            this.i += name[0].length;
            if (name[0].length === 256)
                while (/\w/.test(this.s[this.i] ?? ""))
                    this.i += 1;
        }
        out.v += this.s.slice(from, this.i);
        out.dyn = true;
    }
    /** The rest of `${...}`, with nested quotes and expansions. */
    braces() {
        const ignored = { v: "", dyn: false, quoted: false };
        for (;;) {
            const c = this.s[this.i];
            if (c === undefined)
                throw new Unparsable();
            if (c === "}") {
                this.i += 1;
                return;
            }
            if (c === "\\")
                this.i += 2;
            else if (c === "'") {
                const close = this.s.indexOf("'", this.i + 1);
                this.i = close < 0 ? this.i + 1 : close + 1;
            }
            else if (c === '"') {
                this.i += 1;
                this.quotedText('"');
            }
            else if (c === "$" || c === "`")
                this.expansion(ignored);
            else
                this.i += 1;
        }
    }
}
/**
 * Every payment that a shell command makes through a known payment CLI, without duplicates.
 * A payment whose URL cannot be read has `url: null`; it is never dropped. Text that cannot be
 * parsed, or that takes too long to evaluate, gives one `url: null` row for each payment CLI that it names, and
 * nothing otherwise. Throws a TypeError when `command` is not a string.
 */
export function extractPayments(command, clis = DEFAULT_PAYMENT_CLIS) {
    // An empty answer means "no payment", so input that is not a command line must not give one.
    if (typeof command !== "string")
        throw new TypeError("extractPayments expects the command line as a string");
    const scan = new Scan(clis);
    scan.script(command, 0);
    if (scan.exhausted)
        for (const cli of scan.allNames(command))
            scan.unreadable(cli);
    const seen = new Set();
    return scan.rows.filter((row) => {
        const key = `${row.cli}\0${row.url ?? ""}\0${row.method}`;
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    });
}
