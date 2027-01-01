"""Opt-in evidence readers. Print a bounded JSON excerpt for manual review.
No chat completion, writes, login session, arbitrary server commands or automatic upload.
"""
import argparse
import http.client
import json
import os
from pathlib import Path
import re
import ssl
import subprocess
from threading import Timer
from urllib.parse import urlencode


def releases(repo):
    if not re.fullmatch(r"[A-Za-z0-9_-]{1,39}/[A-Za-z0-9_-][A-Za-z0-9._-]{0,99}", repo):
        raise ValueError("Expected owner/repo")
    for page in (1, 2):
        query = urlencode({"per_page": 5, "page": page})
        path = f"/repos/{repo}/releases?{query}"
        ctx = ssl.create_default_context()
        if Path("/etc/ssl/cert.pem").is_file():
            ctx.load_verify_locations("/etc/ssl/cert.pem")
        conn = http.client.HTTPSConnection("api.github.com", timeout=12, context=ctx)
        try:
            conn.request("GET", path, headers={"User-Agent": "Inkstone-research-example"})
            response = conn.getresponse()
            raw = response.read(1024 * 1024 + 1)
            if response.status != 200 or len(raw) > 1024 * 1024:
                raise ValueError("No public data")
            rows = json.loads(raw)
            if not isinstance(rows, list):
                raise ValueError("Expected an array")
            yield {"source": "https://api.github.com" + path, "page": page,
                   "releases": [{k: v[k] for k in ("tag_name", "published_at", "prerelease", "html_url")}
                                for v in rows[:5] if not v["draft"]]}
        finally:
            conn.close()


def search(binary, query):
    # The human chooses the trusted local Inkstone binary and a read-only connection.
    # No remote response supplies a program, a tool name, an argument or a URL.
    if not binary.is_absolute() or binary.name not in ("inkstone-cli", "inkstone-cli.exe"):
        raise ValueError("Choose the installed inkstone-cli")
    if not 0 < len(query.strip()) <= 100:
        raise ValueError("Expected a short query")
    env = {k: os.environ[k] for k in ("INKSTONE_CLI_TOKEN", "INKSTONE_SPACE")}
    for key in ("HOME", "CFFIXED_USER_HOME", "APPDATA", "USERPROFILE", "SystemRoot", "XDG_DATA_HOME"):
        if key in os.environ:
            env[key] = os.environ[key]
    with subprocess.Popen([str(binary), "mcp"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.DEVNULL, env=env) as client:
        deadline = Timer(20, client.kill)
        deadline.start()
        try:
            def rpc(method, params, ident=None):
                msg = dict(jsonrpc="2.0", method=method, params=params)
                if ident is not None:
                    msg["id"] = ident
                client.stdin.write((json.dumps(msg) + "\n").encode())
                client.stdin.flush()
                if ident is not None:
                    reply = json.loads(client.stdout.readline(262144))
                    if reply.get("id") != ident or "result" not in reply:
                        raise ValueError("RPC failed")
                    return reply["result"]
            rpc("initialize", {"protocolVersion": "2025-06-18", "capabilities": {},
                "clientInfo": {"name": "Inkstone evidence example", "version": "1"}}, 1)
            rpc("notifications/initialized", {})
            tools = rpc("tools/list", {}, 2)["tools"]
            tool = "inkstone_search"
            if not any(t["name"] == tool and t.get("annotations", {}).get("readOnlyHint") is True for t in tools):
                raise ValueError("Read-only search unavailable")
            resp = rpc("tools/call", {"name": tool, "arguments": {"query": query}}, 3)
            if resp.get("isError"):
                raise ValueError("Search unavailable")
            rows = json.loads(resp["content"][0]["text"])["result"]["results"]
            return {"source": "stdio", "tool": tool, "results": rows[:5]}
        finally:
            deadline.cancel()
            if client.poll() is None:
                client.kill()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--releases", metavar="OWNER/REPO")
    mode.add_argument("--query", metavar="TEXT")
    parser.add_argument("--cli", type=Path, default=Path("/Applications/Inkstone.app/Contents/MacOS/inkstone-cli"))
    args = parser.parse_args()
    try:
        records = releases(args.releases) if args.releases else [search(args.cli, args.query)]
        for result in records:
            print(json.dumps(result, ensure_ascii=False))
    except (KeyError, IndexError, OSError, ValueError, TypeError, http.client.HTTPException):
        parser.exit(1, "Source unavailable. Paste an excerpt into Work instead.\n")
