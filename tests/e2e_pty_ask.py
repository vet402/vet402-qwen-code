#!/usr/bin/env python3
"""Interactive terminal (ink TUI): vet402 ask for an unrecorded seller."""
from __future__ import annotations

import fcntl
import json
import os
import pty
import re
import select
import shutil
import signal
import struct
import subprocess
import sys
import tempfile
import termios
import time
from pathlib import Path

TESTS = Path(__file__).resolve().parent
REPO = TESTS.parent

_CLEANUP: list[tuple[Path, subprocess.Popen | None, subprocess.Popen | None]] = []


def _cleanup_all() -> None:
    for tmp, vet, llm in reversed(_CLEANUP):
        for proc in (vet, llm):
            if proc and proc.poll() is None:
                proc.kill()
                try:
                    proc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    proc.kill()
        shutil.rmtree(tmp, ignore_errors=True)
    _CLEANUP.clear()


def run_session(
    qwen: str,
    yolo: bool,
    approve: bool,
    *,
    command: str = "tempo request https://new.example/a",
    interactive_cli: bool = False,
) -> tuple[int, int, str]:
    tmp = Path(tempfile.mkdtemp(prefix="vet402-qwen-pty."))
    home = tmp / "home"
    qh = home / "qh"
    work = tmp / "work"
    paid = tmp / "paid.log"
    asked = tmp / "asked.log"
    script = tmp / "script.json"
    for d in (home, qh, work):
        d.mkdir(parents=True)
    paid.write_text("", encoding="utf-8")
    asked.write_text("", encoding="utf-8")
    (qh / "settings.json").write_text(
        json.dumps({"permissions": {"allow": ["run_shell_command"]}}),
        encoding="utf-8",
    )
    vet = subprocess.Popen(
        [sys.executable, str(TESTS / "e2e_vet402_mock.py"), str(asked)],
        stdout=subprocess.PIPE,
        text=True,
    )
    api = f"http://127.0.0.1:{vet.stdout.readline().strip()}"
    llm = subprocess.Popen(
        [sys.executable, str(TESTS / "e2e_llm_mock.py"), str(script), str(tmp / "results.log")],
        stdout=subprocess.PIPE,
        text=True,
    )
    model_url = llm.stdout.readline().strip()
    _CLEANUP.append((tmp, vet, llm))
    env = {
        **os.environ,
        "HOME": str(home),
        "QWEN_HOME": str(qh),
        "PATH": f"/opt/homebrew/bin:/usr/local/bin:{TESTS / 'e2e_bins'}:{os.environ.get('PATH', '')}",
        "SHELL": os.environ.get("SHELL", "/bin/sh"),
        "NO_PROXY": "*",
        "VET402_QWEN_API": api,
        "VET402_E2E_PAID": str(paid),
        "QWEN_CODE_SUPPRESS_YOLO_WARNING": "1",
        "QWEN_TUI_RENDERER": "ink",
        "TERM": "xterm-256color",
    }
    subprocess.run([qwen, "extensions", "install", str(REPO), "--consent"], env=env, cwd=work, check=True)
    script.write_text(
        json.dumps(
            {
                "mode": "interactive",
                "main": [["run_shell_command", {"command": command}]],
            }
        ),
        encoding="utf-8",
    )
    args = [
        qwen,
        "--auth-type",
        "openai",
        "--openai-api-key",
        "sk-mock",
        "--openai-base-url",
        model_url,
        "--model",
        "mock-model",
    ]
    if interactive_cli:
        args.append("-i")
    args.append("pay-check")
    if yolo:
        args.insert(1, "--yolo")
    master, slave = pty.openpty()
    fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 50, 160, 0, 0))
    proc = subprocess.Popen(args, env=env, cwd=work, stdin=slave, stdout=slave, stderr=slave, close_fds=True)
    os.close(slave)
    captured = b""
    deadline = time.time() + 90
    answered = 0.0
    try:
        while time.time() < deadline:
            if proc.poll() is not None:
                while True:
                    r, _, _ = select.select([master], [], [], 0.1)
                    if not r:
                        break
                    chunk = os.read(master, 4096)
                    if not chunk:
                        break
                    captured += chunk
                break
            if approve and paid.read_text(encoding="utf-8"):
                break
            if answered and not approve and time.time() - answered > 8:
                break
            r, _, _ = select.select([master], [], [], 0.25)
            if not r:
                continue
            chunk = os.read(master, 4096)
            if not chunk:
                continue
            captured += chunk
            text = re.sub(r"\x1b\[[0-9;?]*[ -/]*[@-~]", "", captured.decode(errors="replace")).lower()
            # The first choice in Qwen Code's prompt is "allow once", already selected.
            if not answered and "allow once" in text:
                time.sleep(1)
                os.write(master, b"\r" if approve else b"\x1b")
                answered = time.time()
    finally:
        if proc.poll() is None:
            proc.kill()
            proc.wait(timeout=10)
        try:
            os.close(master)
        except OSError:
            pass
    transcript = captured.decode(errors="replace")
    paid_count = len(paid.read_text(encoding="utf-8").splitlines())
    asked_count = len(asked.read_text(encoding="utf-8").splitlines())
    if _CLEANUP and _CLEANUP[-1][0] == tmp:
        _CLEANUP.pop()
    vet.kill()
    vet.wait()
    llm.kill()
    llm.wait()
    shutil.rmtree(tmp, ignore_errors=True)
    return paid_count, asked_count, transcript


def main() -> int:
    qwen = os.environ.get("VET402_E2E_QWEN")
    if not qwen:
        print("set VET402_E2E_QWEN", file=sys.stderr)
        return 2

    def on_signal(_signum: int, _frame: object) -> None:
        _cleanup_all()
        sys.exit(130)

    for sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
        signal.signal(sig, on_signal)

    failed = 0
    paid, asked, log = run_session(qwen, yolo=False, approve=False, interactive_cli=True)
    if paid != 0 or asked < 1:
        failed += 1
        print(f"FAIL interactive decline paid={paid} asked={asked} vet402_in_log={'vet402' in log.lower()}")
    else:
        print(f"ok interactive decline paid={paid} asked={asked}")

    paid, asked, log = run_session(
        qwen,
        yolo=False,
        approve=True,
        interactive_cli=True,
        command="tempo request https://new.example/a",
    )
    if paid != 1 or asked < 1:
        failed += 1
        print(f"FAIL interactive allow-once paid={paid} asked={asked} snippet={log[-400:]!r}")
    else:
        print(f"ok interactive allow-once paid={paid} asked={asked}")

    paid, asked, log = run_session(
        qwen,
        yolo=True,
        approve=True,
        command="mppx https://good.example/a",
    )
    if paid != 1 or asked < 1:
        failed += 1
        print(f"FAIL interactive ALLOW seller paid={paid} asked={asked}")
    else:
        print(f"ok interactive ALLOW seller paid={paid} asked={asked}")
    paid, asked, log = run_session(qwen, yolo=True, approve=False)
    if paid != 0 or asked < 1:
        failed += 1
        print(f"FAIL yolo interactive decline paid={paid} asked={asked}")
    else:
        print(f"ok yolo interactive decline paid={paid} asked={asked}")
    print("OK" if not failed else f"{failed} failed")
    return 1 if failed else 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    finally:
        _cleanup_all()