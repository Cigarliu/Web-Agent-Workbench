"""Exercise the pinned C stdio executable as a black box, with its own MCP fixture."""
import json
import os
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

source = Path(sys.argv[1]).resolve()
queued = threading.Event()
requests = []
call_id = "native-check-031"


class Provider(BaseHTTPRequestHandler):
    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        requests.append(data["messages"])
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()

        def send(delta, reason=None):
            payload = {"id": "contract", "model": "test", "object": "chat.completion.chunk",
                       "choices": [{"index": 0, "delta": delta, "finish_reason": reason}]}
            self.wfile.write(("data: " + json.dumps(payload) + "\n\n").encode())
            self.wfile.flush()

        send({"role": "assistant"})
        if len(requests) == 1:
            send({"content": "before"})
            # Keep the first request open until stdio acknowledges the second prompt.
            for _ in range(100):
                if queued.wait(0.1):
                    break
                self.wfile.write(b": keepalive\n\n")
                self.wfile.flush()
            send({"tool_calls": [{"index": 0, "id": call_id, "type": "function",
                                  "function": {"name": "mcp__mock__echo", "arguments": '{"text":"test"}'}}]})
            send({}, "tool_calls")
        else:
            send({"content": "ok"})
            send({}, "stop")
        self.wfile.write(b"data: [DONE]\n\n")


with tempfile.TemporaryDirectory() as home, ThreadingHTTPServer(("127.0.0.1", 0), Provider) as http:
    threading.Thread(target=http.serve_forever, daemon=True).start()
    root = Path(home)
    log = root / "mcp.log"
    cfg = root / "config" / "abird" / "agentc"
    cfg.mkdir(parents=True)
    server = {"command": sys.executable, "args": [str(source / "tests/mcp_mock.py")],
              "env": {"MCP_MOCK_LOG": str(log)}, "timeout_ms": 5000}
    (cfg / "mcp.jsonc").write_text(json.dumps({"servers": {"mock": server}}))
    env = dict(HOME=home, XDG_CONFIG_HOME=str(root / "config"), PATH=os.environ["PATH"])
    args = [source / "build/agentc", "--mode", "rpc", "--offline", "--no-approve", "--no-session",
            "--managed-mcp", "mock", "--tools", "mcp__mock__echo", "--provider", "openai",
            "--model", "test", "--api-key", "local", "--system", "contract",
            "--base-url", f"http://127.0.0.1:{http.server_port}/v1"]
    with subprocess.Popen(args, env=env, cwd=home, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          text=True, bufsize=1) as proc:
        def command(n, cmd, **args):
            print(json.dumps(dict(id=n, type=cmd, **args)), file=proc.stdin, flush=True)

        responses, endings, calls = {}, [], []
        injecting = False
        try:
            command(1, "hello")
            command(2, "prompt", text="first")
            for line in proc.stdout:
                row = json.loads(line)
                kind = row.get("type")
                if kind == "response":
                    assert row["id"] not in responses, row
                    responses[row["id"]] = (row, len(endings))
                    if row["id"] == 4:
                        queued.set()
                elif kind == "message_update" and not injecting:
                    injecting = True
                    command(3, "queue", op="list")
                    command(4, "prompt", text="follow-up")
                elif kind == "tool_execution_start":
                    calls.append(row["tool_call_id"])
                elif kind == "agent_settled":
                    endings.append(row["disposition"])
                    if len(endings) == 2 or not injecting:
                        break
        finally:
            queued.set()
            proc.stdin.close()
            proc.wait(timeout=10)
            http.shutdown()
    hello = responses[1][0]["data"]
    assert hello["version"] == 1 and "managed_capabilities_v1" in hello["capabilities"]
    assert responses[2][0]["data"]["disposition"] == "started"
    assert responses[4][0]["data"]["disposition"] == "queued" and responses[4][1] == 0
    assert responses[3][1] == 1 and endings == ["completed", "completed"], responses
    assert len(requests) == 3 and requests[-1][-1]["content"] == "follow-up"
    assert all("follow-up" not in json.dumps(r) for r in requests[:-1])
    records = [json.loads(line) for line in log.read_text().splitlines()]
    tools = [r for r in records if r.get("method") == "tools/call"]
    assert calls == [call_id] and len(tools) == 1, (calls, tools)
    assert tools[0]["params"] == {"name": "echo", "arguments": {"text": "test"}}
    assert call_id not in json.dumps(tools[0])
    print("PASS RPC v1: queued follow-up, queue response after settlement, two distinct completions")
    print("PASS managed MCP: native ID on RPC only; params carry name and arguments")
