#!/usr/bin/env python3
"""Minimal OpenAI Responses API mock (SSE) for codex exec e2e."""
from __future__ import annotations

import json
import queue
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

Json = dict[str, Any]


def sse(events: list[Json]) -> str:
    chunks: list[str] = []
    for event in events:
        chunks.append(f"event: {event['type']}\ndata: {json.dumps(event)}\n")
    return "\n".join(chunks) + "\n"


def ev_response_created(response_id: str) -> Json:
    return {"type": "response.created", "response": {"id": response_id}}


def ev_completed(response_id: str) -> Json:
    return {
        "type": "response.completed",
        "response": {
            "id": response_id,
            "usage": {"input_tokens": 1, "output_tokens": 1, "total_tokens": 2},
        },
    }


def ev_assistant_message(item_id: str, text: str) -> Json:
    return {
        "type": "response.output_item.done",
        "item": {
            "type": "message",
            "role": "assistant",
            "id": item_id,
            "content": [{"type": "output_text", "text": text}],
        },
    }


def ev_custom_call(call_id: str, name: str, text: str) -> Json:
    item = {"type": "custom_tool_call", "call_id": call_id, "name": name, "input": text}
    return {"type": "response.output_item.done", "item": item}


def ev_function_call(
    call_id: str, name: str, arguments: str, *, namespace: str | None = None
) -> Json:
    item: Json = {
        "type": "function_call",
        "call_id": call_id,
        "name": name,
        "arguments": arguments,
    }
    if namespace is not None:
        item["namespace"] = namespace
    return {"type": "response.output_item.done", "item": item}


class _ResponsesHttpServer(ThreadingHTTPServer):
    mock: "MockResponsesServer"


class MockResponsesServer:
    def __init__(self) -> None:
        self._responses: queue.Queue[str] = queue.Queue()
        self.posts = 0
        self.bodies: list[Json] = []
        self._server = _ResponsesHttpServer(("127.0.0.1", 0), _Handler)
        self._server.mock = self
        self._thread = threading.Thread(target=self._server.serve_forever, daemon=True)
        self._thread.start()

    @property
    def url(self) -> str:
        host, port = self._server.server_address
        return f"http://{host}:{port}"

    def close(self) -> None:
        self._server.shutdown()
        self._server.server_close()
        self._thread.join(timeout=2)

    def enqueue_sse(self, body: str) -> None:
        self._responses.put(body)

    def enqueue_turn(self, *calls: Json) -> None:
        """One response per call, then a closing message."""
        for i, call in enumerate(calls):
            self.enqueue_sse(sse([ev_response_created(f"r{i}"), call, ev_completed(f"r{i}")]))
        self.enqueue_sse(
            sse([ev_response_created("end"), ev_assistant_message("m", "done"), ev_completed("end")])
        )

    def _next_body(self) -> str:
        return self._responses.get(timeout=30)


class _Handler(BaseHTTPRequestHandler):
    server: _ResponsesHttpServer  # type: ignore[assignment]

    def log_message(self, *_args) -> None:
        return

    def do_GET(self) -> None:
        if self.path.endswith("/models") or self.path.endswith("/v1/models"):
            body = json.dumps(
                {"object": "list", "data": [{"id": "mock-model", "object": "model"}]}
            ).encode("utf-8")
            self.send_response(200)
            self.send_header("content-type", "application/json")
            self.send_header("content-length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        self.send_error(404)

    def do_POST(self) -> None:
        length = int(self.headers.get("content-length", "0"))
        raw = self.rfile.read(length)
        if not (self.path.endswith("/responses") or self.path.endswith("/v1/responses")):
            self.send_error(404)
            return
        self.server.mock.posts += 1
        self.server.mock.bodies.append(json.loads(raw))
        body = self.server.mock._next_body()
        self.send_response(200)
        self.send_header("content-type", "text/event-stream")
        self.end_headers()
        for chunk in body.split("\n\n"):
            if not chunk.strip():
                continue
            self.wfile.write(f"{chunk}\n\n".encode("utf-8"))
            self.wfile.flush()
            time.sleep(0.01)
