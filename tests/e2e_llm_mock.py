#!/usr/bin/env python3
"""e2e only: a scripted model. argv[1] holds the tool calls, one per turn; argv[2] gets the results."""
import atexit
import json
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *_args) -> None:
        return

    def do_POST(self) -> None:
        request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        messages = request.get("messages", [])
        script = json.load(open(sys.argv[1], encoding="utf-8"))
        body = json.dumps(messages)
        # A subagent sees the prompt it was given, not the one of the main agent.
        if "MAIN-PROMPT" in body:
            steps = script["main"]
        elif script.get("mode") == "interactive":
            steps = script["main"]
        else:
            steps = script.get("sub", [])
        done = sum(1 for m in messages if m["role"] == "assistant" and m.get("tool_calls"))
        with open(sys.argv[2], "a", encoding="utf-8") as log:
            log.write(json.dumps([m.get("content") for m in messages if m["role"] == "tool"]) + "\n")
        delta, reason = {"role": "assistant", "content": "done"}, "stop"
        if done < len(steps):
            name, args = steps[done]
            call = {"index": 0, "id": f"c{done}", "type": "function", "function": {"name": name, "arguments": json.dumps(args)}}
            delta, reason = {"role": "assistant", "content": None, "tool_calls": [call]}, "tool_calls"
        base = {"id": "x", "created": 1, "model": "mock-model"}
        usage = {"prompt_tokens": 1, "completion_tokens": 1, "total_tokens": 2}
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream" if request.get("stream") else "application/json")
        self.end_headers()
        if request.get("stream"):
            for choice in ({"index": 0, "delta": delta, "finish_reason": None}, {"index": 0, "delta": {}, "finish_reason": reason}):
                chunk = {**base, "object": "chat.completion.chunk", "choices": [choice], "usage": usage}
                self.wfile.write(b"data: " + json.dumps(chunk).encode() + b"\n\n")
            self.wfile.write(b"data: [DONE]\n\n")
        else:
            choice = {"index": 0, "message": delta, "finish_reason": reason}
            self.wfile.write(json.dumps({**base, "object": "chat.completion", "choices": [choice], "usage": usage}).encode())


server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
atexit.register(server.shutdown)
print(f"http://127.0.0.1:{server.server_address[1]}/v1", flush=True)
server.serve_forever()
