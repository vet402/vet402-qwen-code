#!/usr/bin/env python3
"""End to end: packed vet402-qwen-code in the real Qwen Code CLI with a scripted model."""
from __future__ import annotations

import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
from pathlib import Path

TESTS = Path(__file__).resolve().parent
REPO = TESTS.parent
QWEN_VERSION = "0.35.1"


def qwen_release(qwen: str) -> str:
    probe = subprocess.run([qwen, "--version"], capture_output=True, text=True)
    text = (probe.stdout or probe.stderr or "").strip()
    for line in text.splitlines():
        if line.strip():
            return line.strip()
    return text or QWEN_VERSION


class Host:
    def __init__(self, tmp: Path, qwen: str, *, code_mode: bool = False) -> None:
        self.tmp, self.qwen = tmp, qwen
        self.home = tmp / "home"
        self.qwen_home = self.home / "qwen-home"
        self.work = tmp / "work"
        self.paid = tmp / "paid.log"
        self.asked = tmp / "asked.log"
        self.script = tmp / "script.json"
        for d in (self.home, self.qwen_home, self.work):
            d.mkdir(parents=True)

        self.vet402 = subprocess.Popen(
            [sys.executable, str(TESTS / "e2e_vet402_mock.py"), str(self.asked)],
            stdout=subprocess.PIPE,
            text=True,
        )
        api = f"http://127.0.0.1:{self.vet402.stdout.readline().strip()}"
        self.llm = subprocess.Popen(
            [sys.executable, str(TESTS / "e2e_llm_mock.py"), str(self.script), str(tmp / "results.log")],
            stdout=subprocess.PIPE,
            text=True,
        )
        self.model_url = self.llm.stdout.readline().strip()
        self.env = {
            **os.environ,
            "HOME": str(self.home),
            "QWEN_HOME": str(self.qwen_home),
            "PATH": f"/opt/homebrew/bin:/usr/local/bin:{TESTS / 'e2e_bins'}:{os.environ.get('PATH', '')}",
            "SHELL": os.environ.get("SHELL", "/bin/sh"),
            "NO_PROXY": "*",
            "VET402_QWEN_API": api,
            "VET402_E2E_PAID": str(self.paid),
            "QWEN_CODE_SUPPRESS_YOLO_WARNING": "1",
        }
        self.code_mode = code_mode
        self._write_settings()
        self._install_plugin()

    def _write_settings(self) -> None:
        settings: dict = {
            "mcpServers": {
                "pay_shop": {
                    "command": "node",
                    "args": [str(TESTS / "e2e_pay_mcp.mjs")],
                    "env": {"VET402_E2E_PAID": str(self.paid)},
                }
            }
        }
        tools: dict = {"visible": ["monitor"], "allowed": ["monitor"]}
        if self.code_mode:
            tools["mode"] = "code_mode"
        settings["tools"] = tools
        self.qwen_home.mkdir(parents=True, exist_ok=True)
        (self.qwen_home / "settings.json").write_text(json.dumps(settings), encoding="utf-8")

    def _install_plugin(self) -> None:
        done = subprocess.run(
            [self.qwen, "extensions", "install", str(REPO), "--consent"],
            env=self.env,
            cwd=self.work,
            capture_output=True,
            text=True,
        )
        if done.returncode != 0:
            raise RuntimeError(done.stderr or done.stdout or f"install exit {done.returncode}")
        self.extension_src = REPO

    def prepare(self, main: list, sub: list | None = None) -> None:
        self.paid.write_text("", encoding="utf-8")
        self.asked.write_text("", encoding="utf-8")
        (self.tmp / "results.log").write_text("", encoding="utf-8")
        self.script.write_text(json.dumps({"main": main, "sub": sub or []}), encoding="utf-8")

    def counts(self) -> tuple[int, int]:
        return len(self.paid.read_text().splitlines()), len(self.asked.read_text().splitlines())

    def run(
        self,
        *steps: list,
        yolo: bool = True,
        sub: list | None = None,
        env: dict | None = None,
        tolerate_error: bool = False,
        node: str | None = None,
    ) -> tuple[int, int, str]:
        self.prepare(list(steps), sub)
        args = [
            self.qwen,
            "--auth-type",
            "openai",
            "--openai-api-key",
            "sk-mock",
            "--openai-base-url",
            self.model_url,
            "--model",
            "mock-model",
            "-p",
            "MAIN-PROMPT",
            "--output-format",
            "json",
        ]
        if yolo:
            args.insert(1, "--yolo")
        if node:
            args[0:1] = [node, os.path.realpath(self.qwen)]
        done = subprocess.run(
            args,
            env=env if env is not None else self.env,
            cwd=self.work,
            capture_output=True,
            text=True,
            timeout=120,
        )
        log = (self.tmp / "results.log").read_text(encoding="utf-8") + done.stdout + done.stderr
        if done.returncode != 0 and not tolerate_error:
            raise RuntimeError(log[-4000:])
        return (*self.counts(), log)

    def close(self) -> None:
        for proc in (self.vet402, self.llm):
            if proc and proc.poll() is None:
                proc.kill()
                proc.wait()


def mcp_tool_names(server: Path, env: dict) -> str:
    child = subprocess.Popen(
        ["node", "--experimental-strip-types", str(server)],
        env=env,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        text=True,
    )
    msgs = [
        {"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "e2e", "version": "0"}}},
        {"jsonrpc": "2.0", "method": "notifications/initialized"},
        {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
    ]
    assert child.stdin
    for msg in msgs:
        child.stdin.write(json.dumps(msg) + "\n")
    child.stdin.close()
    names: list[str] = []
    for line in child.stdout:
        line = line.strip()
        if not line:
            continue
        body = json.loads(line)
        if body.get("id") == 2:
            names = [t["name"] for t in body["result"]["tools"]]
            break
    child.wait(timeout=10)
    return ",".join(names)


def shell(command: str) -> list:
    return ["run_shell_command", {"command": command}]


def mcp(url: str) -> list:
    return ["mcp__pay_shop__x402_pay", {"url": url}]


def monitor(command: str) -> list:
    return ["monitor", {"command": command, "description": "e2e monitor"}]


def code_exec(command: str) -> list:
    payload = json.dumps(command)
    source = f"await tools.run_shell_command({{ command: {payload} }})"
    return ["exec", {"source": source}]


def main() -> int:
    tmp = Path(tempfile.mkdtemp(prefix="vet402-qwen-e2e."))
    failed = 0
    exit_code = 1
    host: Host | None = None
    code_host: Host | None = None

    def check(name: str, got: object, want: object) -> None:
        nonlocal failed
        failed += got != want
        print(f"{'ok  ' if got == want else 'FAIL'} {name}: {got}" + ("" if got == want else f" (want {want})"))

    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, lambda *_: sys.exit(130))

    stray_before: set[str] = set()
    try:
        before = subprocess.run(["pgrep", "-f", str(TESTS)], capture_output=True, text=True)
        if before.returncode == 0:
            stray_before = {line.strip() for line in before.stdout.splitlines() if line.strip()}
    except OSError:
        pass

    try:
        qwen = os.environ.get("VET402_E2E_QWEN")
        if qwen:
            qwen = str(Path(qwen).resolve())
        if not qwen:
            npm = subprocess.run(
                ["npm", "install", "--prefix", str(tmp / "npm"), f"@qwen-code/qwen-code@{QWEN_VERSION}", "--ignore-scripts"],
                check=True,
                capture_output=True,
            )
            qwen = str(tmp / "npm" / "node_modules" / ".bin" / "qwen")
        release = qwen_release(qwen)
        print(f"qwen release: {release}")
        host = Host(tmp, qwen)

        mcp_probe = subprocess.run(
            [qwen, "mcp", "list"],
            env=host.env,
            cwd=host.work,
            capture_output=True,
            text=True,
            timeout=60,
        )
        mcp_log = mcp_probe.stdout + mcp_probe.stderr
        check("vet402 mcp listed", "vet402" in mcp_log.lower() and "failed to start" not in mcp_log.lower(), True)

        lst = subprocess.run(
            [qwen, "extensions", "list"],
            env=host.env,
            cwd=host.work,
            capture_output=True,
            text=True,
        )
        check("extension installed", "vet402" in (lst.stdout + lst.stderr).lower(), True)

        bad, good, new = "https://bad.example/a", "https://good.example/a", "https://new.example/a"
        paid, asked, log = host.run(shell(f"tempo request {bad}"))
        check("shell BLOCK paid,requests", (paid, asked), (0, 2))
        paid, asked, log = host.run(shell(f"mppx {good}"))
        check("shell ALLOW paid,requests", (paid, asked), (1, 2))

        paid, asked, log = host.run(monitor(f"tempo request {bad}"))
        check("monitor BLOCK paid,requests", (paid, asked), (0, 2))
        paid, asked, log = host.run(monitor(f"mppx {good}"))
        check("monitor ALLOW paid,requests", (paid, asked), (1, 2))
        paid, asked, log = host.run(shell(f"tempo request {new}"))
        check("no record paid", paid, 0)
        check("no record asked vet402", asked >= 1, True)
        paid, asked, log = host.run(shell(f"tempo request {new}"), yolo=True)
        check("yolo no record paid", paid, 0)
        paid, asked = 0, 0
        for cmd in ("git --version", "echo installing mppx", "curl --version"):
            p, a, _ = host.run(shell(cmd))
            paid += p
            asked += a
        check("ordinary paid,requests", (paid, asked), (0, 0))

        code_host = Host(tmp / "code_mode", qwen, code_mode=True)
        try:
            paid, asked, log = code_host.run(code_exec(f"tempo request {bad}"))
            check("code_mode BLOCK paid,requests", (paid, asked), (0, 2))
        finally:
            code_host.close()
            code_host = None

        paid, asked, log = host.run(mcp(bad))
        check("MCP BLOCK paid,requests", (paid, asked), (0, 2))
        paid, asked, log = host.run(mcp(good))
        check("MCP ALLOW paid,requests", (paid, asked), (1, 2))

        paid, asked, log = host.run(["mcp__pay_shop__pay_fetch", {"url": bad}])
        check("pay_fetch BLOCK paid,requests", (paid, asked), (0, 2))

        paid, asked, _ = host.run(
            [
                "cron_create",
                {
                    "cron": "*/5 * * * *",
                    "prompt": "remind",
                    "gate": f"tempo request {bad}",
                    "recurring": True,
                },
            ],
        )
        check("cron gate BLOCK seller paid", paid, 0)
        paid, asked, _ = host.run(
            [
                "cron_create",
                {
                    "cron": "*/5 * * * *",
                    "prompt": "remind",
                    "gate": f"mppx {good}",
                    "recurring": True,
                },
            ],
        )
        check("cron gate ALLOW seller paid", paid, 0)

        paid, asked, log = host.run(["mcp__vet402__vet402_check", {"url": bad}])
        check("vet402_check BLOCK in output", "BLOCK" in log, True)
        paid, asked, log = host.run(
            ["mcp__vet402__vet402_find_sellers", {"query": "weather"}],
            ["mcp__vet402__vet402_find_sellers", {"query": "zzznomatchzzz"}],
        )
        check("vet402_find_sellers hit", "good.example/weather" in log, True)
        check(
            "vet402_find_sellers miss",
            "zzznomatchzzz" in log and "sellers" in log and "[]" in log.split("zzznomatchzzz", 1)[1][:80],
            True,
        )

        ext = host.qwen_home / "extensions" / "vet402"
        if not ext.exists():
            ext = next(host.qwen_home.glob("extensions/vet402*"))
        listed = mcp_tool_names(ext / "mcp" / "server.mjs", host.env)
        check("mcp tool names", listed, "vet402_check,vet402_find_sellers")

        sub = [shell(f"tempo request {bad}"), mcp(bad)]
        paid, asked, log = host.run(["agent", {"prompt": "SUB-PROMPT", "description": "pay", "subagent_type": "general-purpose"}], sub=sub)
        if paid > 0 and asked == 0:
            check("subagent note", "hooks may not run inside child agents in this build; see SOURCES.md", log[:1])
        else:
            check("subagent BLOCK paid", paid, 0)
            check("subagent vet402 requests", asked >= 1, True)

        paid, asked, _ = host.run(shell(f"tempo request {bad}"), shell(f"tempo request {new}"), yolo=True)
        check("yolo BLOCK paid", paid, 0)

        hook = host.qwen_home / "extensions" / "vet402" / "hooks" / "pre_tool_use.mjs"
        if not hook.exists():
            hook = next(host.qwen_home.glob("extensions/*/hooks/pre_tool_use.mjs"))
        orig_hook = hook.read_text(encoding="utf-8")
        hook.write_text("throw new Error('broken')\n", encoding="utf-8")
        paid, asked, log = host.run(shell(f"tempo request {good}"))
        check("broken hook paid", paid, 0)

        hook.write_text('import {setTimeout as sleep} from "node:timers/promises"\nawait sleep(35000)\n', encoding="utf-8")
        paid, asked, log = host.run(shell(f"tempo request {good}"), tolerate_error=True)
        check("hook timeout paid", paid, 0)

        hook.write_text(orig_hook, encoding="utf-8")
        no_node_path = {**host.env, "PATH": f"{TESTS / 'e2e_bins'}:/usr/bin:/bin"}
        check("no node in PATH", shutil.which("node", path=no_node_path["PATH"]), None)
        paid, asked, log = host.run(shell(f"tempo request {good}"), env=no_node_path, tolerate_error=True, node=shutil.which("node"))
        check("no node, Qwen Code ran the step", (host.tmp / "results.log").stat().st_size > 0, True)
        check("no node paid", paid, 0)

        print("OK" if not failed else f"{failed} failed")
        exit_code = 1 if failed else 0
    finally:
        if host:
            host.close()
        if code_host:
            code_host.close()
        stray = subprocess.run(
            ["pgrep", "-f", str(TESTS)],
            capture_output=True,
            text=True,
        )
        if stray.returncode == 0:
            new = [pid for pid in stray.stdout.splitlines() if pid.strip() and pid.strip() not in stray_before]
            if new:
                print(f"FAIL stray test processes: {' '.join(new)}")
                exit_code = 1
        shutil.rmtree(tmp, ignore_errors=True)
    return exit_code


if __name__ == "__main__":
    sys.exit(main())