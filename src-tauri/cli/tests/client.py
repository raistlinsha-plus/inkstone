"""An external JSON client. All inputs and credentials belong to its temporary fixture."""
from contextlib import closing, contextmanager
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
from threading import Timer
import uuid


def digest(value):
    return sha256(value.encode()).hexdigest()


def index_filename(root):
    # The desktop hashes Rust's canonical path, including its Windows verbatim prefix.
    path = str(root.resolve())
    if os.name == "nt" and not path.startswith("\\\\?\\"):
        if path.startswith("\\\\"):
            path = "\\\\?\\UNC\\" + path[2:]
        else:
            path = "\\\\?\\" + path
    return digest(path) + ".sqlite3"


@contextmanager
def database(path):
    # SQLite's transaction context commits on exit but leaves the handle open.
    with closing(sqlite3.connect(path)) as connection:
        with connection:
            yield connection


def fixture(data):
    token = str(uuid.uuid4())
    lib = data / "library"
    lib.mkdir()
    with database(data / "external-connections.sqlite3") as conn:
        conn.execute("CREATE TABLE grants(id TEXT, name TEXT, space TEXT, digest TEXT)")
        conn.execute("INSERT INTO grants VALUES('1','Synthetic client','inbox',?)", (digest(token),))
    with database(lib / "catalog.sqlite3") as catalog:
        catalog.executescript("""
            PRAGMA journal_mode=WAL;
            PRAGMA user_version=4;
            CREATE TABLE projects(id TEXT PRIMARY KEY, title TEXT);
            INSERT INTO projects VALUES('inbox','Inbox');
            CREATE TABLE documents(id TEXT, project TEXT, path TEXT, title TEXT, status TEXT);
        """)
        workspaces = data / "workspaces"
        workspaces.mkdir()
        for space, text in [("inbox", "Autumn reading: eight meetings."), (str(uuid.uuid4()), "Private notes.")]:
            doc = str(uuid.uuid4())
            rel = f"documents/{doc}/Dates.md"
            root = lib / "projects" / space
            target = root / rel
            target.parent.mkdir(parents=True)
            target.write_text(text, encoding="utf-8")
            catalog.execute("INSERT INTO documents VALUES(?,?,?,'Dates.md','ready')", (doc, space, rel))
            with database(workspaces / index_filename(root)) as index:
                index.executescript("""
                    PRAGMA journal_mode=WAL;
                    PRAGMA user_version=3;
                    CREATE TABLE documents(path TEXT, title TEXT);
                    CREATE TABLE chunks(id INTEGER PRIMARY KEY, path TEXT, text TEXT, heading TEXT, start_line INTEGER, end_line INTEGER, hash TEXT);
                    CREATE VIRTUAL TABLE chunk_fts USING fts5(title,heading,field_path,text);
                """)
                index.execute("INSERT INTO documents VALUES(?,'Dates.md')", (rel,))
                index.execute("INSERT INTO chunks VALUES(1,?,?,'',1,1,?)", (rel, text, digest(text)))
                index.execute("INSERT INTO chunk_fts VALUES('Dates','','',?)", (text,))
    return token


def verify(binary, data, token):
    # Never point this client at production data.
    env = {**os.environ, "INKSTONE_CLI_FIXTURE_DIR": str(data),
           "INKSTONE_CLI_TOKEN": token, "INKSTONE_SPACE": "inbox"}
    for version in ["2024-11-05", "2025-03-26", "2025-06-18"]:
        messages = [
            {"jsonrpc": "2.0", "id": 1, "method": "initialize",
             "params": {"protocolVersion": version, "capabilities": {},
                        "clientInfo": {"name": "Legacy", "version": "1"}}},
            {"jsonrpc": "2.0", "method": "notifications/initialized"},
            {"jsonrpc": "2.0", "id": 2, "method": "tools/list"},
            {"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "inkstone_status"}},
        ]
        payload = "".join(json.dumps(m) + "\n" for m in messages)
        result = subprocess.run([binary, "mcp"], input=payload.encode(), env=env,
                                check=True, capture_output=True, timeout=15)
        init, tools, status = [json.loads(line)["result"] for line in result.stdout.splitlines()]
        assert init["protocolVersion"] == version
        assert ("annotations" in tools["tools"][0]) == (version != "2024-11-05")
        assert ("structuredContent" in status) == (version == "2025-06-18")
        assert json.loads(status["content"][0]["text"])["result"]["read"]

    # A single stdio process stays open while the desktop grants, limits and
    # revokes access. A missing response or flush must fail instead of hanging CI.
    with subprocess.Popen([binary, "mcp"], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, env=env) as client:
        deadline = Timer(90, client.kill)
        deadline.start()
        try:
            return verify_session(binary, data, token, client)
        finally:
            deadline.cancel()
            if client.poll() is None:
                client.kill()


def verify_session(binary, data, token, client):
    def command(*args, error=None, credential=token):
        env = {**os.environ, "INKSTONE_CLI_FIXTURE_DIR": str(data), "INKSTONE_CLI_TOKEN": credential, "INKSTONE_SPACE": "inbox"}
        result = subprocess.run([binary, *args, "--json"], capture_output=True, timeout=15, env=env)
        if error:
            assert result.returncode and not result.stdout
            assert json.loads(result.stderr)["error"] == error
        else:
            assert result.returncode == 0, result.stderr
            reply = json.loads(result.stdout)
            assert reply["protocolVersion"] == 1
            return reply["result"]

    def fingerprints():
        # Read-only SQLite connections may create shared-memory lock files and an
        # empty WAL when opening a checkpointed WAL-mode database. Check every
        # durable byte, including any nonempty transaction log.
        return {
            p.relative_to(data): sha256(p.read_bytes()).digest()
            for p in data.rglob("*")
            if p.is_file() and not p.name.endswith("-shm")
            and not (p.name.endswith("-wal") and p.stat().st_size == 0)
        }

    request_id = 0

    def rpc(method, params=None, notification=False):
        nonlocal request_id
        request = {"jsonrpc": "2.0", "method": method}
        if params is not None:
            request["params"] = params
        if not notification:
            request_id += 1
            request["id"] = request_id
        client.stdin.write(json.dumps(request).encode() + b"\n")
        client.stdin.flush()
        if not notification:
            raw = client.stdout.readline()
            assert token.encode() not in raw
            reply = json.loads(raw)
            assert reply["jsonrpc"] == "2.0" and reply["id"] == request_id, reply
            return reply

    def call(name, args=None, error=None):
        reply = rpc("tools/call", {"name": "inkstone_" + name, "arguments": args or {}})
        body = reply["result"]
        result = body["structuredContent"]
        assert json.loads(body["content"][0]["text"]) == result
        if error:
            assert body["isError"] and result["error"] == error, body
        else:
            assert not body["isError"], body
            return result["result"]

    before = fingerprints()
    init = rpc("initialize", {"protocolVersion": "2025-11-25", "capabilities": {},
                              "clientInfo": {"name": "Synthetic", "version": "1"}})
    assert init["result"]["protocolVersion"] == "2025-11-25"
    rpc("notifications/initialized", notification=True)
    assert rpc("ping")["result"] == {}
    docs = {"inkstone_status", "inkstone_search", "inkstone_deep_search", "inkstone_read"}
    assert {v["name"] for v in rpc("tools/list")["result"]["tools"]} == docs
    status = command("status")
    assert call("status") == status and status["read"] and not status["work"]
    call("work_create", {"goal": "reading"}, error="denied")
    call("search", {"space": "elsewhere", "query": "reading"}, error="bad_request")
    command("work", "list", error="denied")
    result = command("search", "--space", "inbox", "--query", "reading")
    assert result["mode"] == "bm25"
    hits = result["results"]
    assert len(hits) == 1
    citation = hits[0]["ref"]
    source = command("read", "--space", "inbox", "--ref", citation)
    assert source["text"] == "Autumn reading: eight meetings."
    assert (source["startLine"], source["endLine"], source["version"]) == (1, 1, hits[0]["version"])
    command("read", "--space", str(uuid.uuid4()), "--ref", citation, error="denied")
    assert call("search", {"query": "reading"}) == result
    deep = command("deep_search", "--query", "reading")
    assert deep["mode"] == "bridges" and deep["results"][0]["ref"] == citation
    assert call("deep_search", {"query": "reading"}) == deep
    call("deep_search", {"query": "reading", "scope": "other"}, error="bad_request")
    assert call("read", {"ref": citation}) == source
    # Hold authorization reads until the ping is answered. The event loop
    # must process cancellation and a second request while A is waiting.
    with database(data / "external-connections.sqlite3") as blocked:
        blocked.execute("BEGIN EXCLUSIVE")
        def search_frame(name, key):
            return {"jsonrpc": "2.0", "id": key, "method": "tools/call",
                    "params": {"name": name, "arguments": {"query": "reading"}}}
        frames = [
            search_frame("inkstone_deep_search", "pending-A"),
            search_frame("inkstone_search", "pending-B"),
            {"jsonrpc": "2.0", "id": "progress", "method": "ping"},
        ]
        client.stdin.write("".join(json.dumps(frame)+"\n" for frame in frames).encode())
        client.stdin.flush()
        assert json.loads(client.stdout.readline()) == {"jsonrpc":"2.0", "id":"progress", "result":{}}
        rpc("notifications/cancelled", {"requestId":"pending-A"}, notification=True)
        # Barrier ensures the cancellation arrived before releasing the lock.
        assert rpc("ping")["result"] == {}
    pair = [json.loads(client.stdout.readline()) for _ in range(2)]
    replies = {r["id"]: r["result"]["structuredContent"] for r in pair}
    assert replies["pending-A"]["error"] == "cancelled", pair
    assert replies["pending-B"]["result"] == result, pair
    assert before == fingerprints()

    second_token = str(uuid.uuid4())
    with database(data / "external-connections.sqlite3") as grant_store:
        grant_store.execute("CREATE TABLE work_permissions(id TEXT PRIMARY KEY)")
        grant_store.execute("INSERT INTO grants VALUES('2','Other client','inbox',?)", (digest(second_token),))
        grant_store.executemany("INSERT INTO work_permissions VALUES(?)", [("1",), ("2",)])
    assert call("status")["work"]
    assert command("work", "templates") == call("work_templates")
    assert len(rpc("tools/list")["result"]["tools"]) == 9
    rpc("tools/call", {"name": "inkstone_work_create", "arguments": {"goal": "ignored"}},
        notification=True)
    assert call("work_list") == []
    created = call("work_create", {"goal": "reading", "requestId": "r1", "template": "check"})
    assert command("work", "create", "--goal", "reading", "--request-id", "r1", "--template", "check") == created
    call("work_create", {"goal": "changed", "requestId":"r1"},error="request_conflict")
    assert created["status"] == "paused" and created["requiresApproval"]
    assert command("work", "list") == [created]
    assert command("work", "get", "--id", created["id"]) == created
    assert command("work", "list", credential=second_token) == []
    for action in ["get", "stop"]:
        command("work", action, "--id", created["id"], credential=second_token, error="denied")
    assert call("work_get", {"id": created["id"]}) == created
    assert call("work_stop", {"id": created["id"]})["status"] == "stopped"
    again = command("work", "create", "--goal", "阅读笔记")
    assert command("work", "stop", "--id", again["id"])["status"] == "stopped"
    with database(data / "external-connections.sqlite3") as grant_store:
        grant_store.execute("DELETE FROM work_permissions WHERE id='1'")
    assert not call("status")["work"]
    call("work_get", {"id": created["id"]}, error="denied")
    assert call("read", {"ref": citation}) == source
    with database(data / "external-connections.sqlite3") as grant_store:
        grant_store.execute("DELETE FROM grants")
    command("read", "--space", "inbox", "--ref", citation, error="denied")
    call("read", {"ref": citation}, error="denied")
    assert rpc("tools/list")["error"]["code"] == -32001
    out, err = client.communicate(timeout=10)
    assert not out and token.encode() not in err and client.returncode == 0
    return f"{source['text']} [{source['title']} L{source['startLine']}]"


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as temp:
        data = Path(temp) / "Inkstone 临时资料"
        data.mkdir()
        print(verify(sys.argv[1], data, fixture(data)))
