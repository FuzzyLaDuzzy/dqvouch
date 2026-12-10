"""Records a real run of the orders example for the live demo: the local server (the one `dqvouch ui` starts) runs
every stage with Gemini, and every answer the interface would get is saved in demo/recording.js, which demo.js
replays in the browser. Nothing is saved if the recording holds a path of this computer or a value from the .env.

usage: python demo/record.py [--config examples/orders/dqvouch.toml] [--env .env] [--out demo/recording.js]
       (docker compose up -d postgres && python examples/orders/load.py first)
"""

import argparse
import getpass
import json
import re
import sys
import tempfile
import time
from pathlib import Path
from unittest import mock

from fastapi.testclient import TestClient
from google import genai

from dqvouch.server import create_app

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
STAGES = ("context", "dimensions", "profiling", "sql_rules", "tests")


def scrub(value, root: Path):
    """A copy of `value` where every text loses the `root` prefix (either slash, with or without one after it)."""
    variants = {str(root), root.as_posix(), str(root).replace("/", "\\")}
    pattern = re.compile("(?:" + "|".join(re.escape(v) for v in sorted(variants, key=len, reverse=True)) + r")[\\/]?",
                         re.IGNORECASE)

    def clean(v):
        if isinstance(v, str):
            return pattern.sub("", v)
        if isinstance(v, list):
            return [clean(x) for x in v]
        if isinstance(v, dict):
            return {clean(k): clean(x) for k, x in v.items()}
        return v
    return clean(value)


def _texts(value, where="$"):
    if isinstance(value, str):
        yield where, value
    elif isinstance(value, list):
        for i, x in enumerate(value):
            yield from _texts(x, f"{where}[{i}]")
    elif isinstance(value, dict):
        for k, x in value.items():
            yield from _texts(k, f"{where}.<key>")
            yield from _texts(x, f"{where}.{k}")


def check_clean(data, secrets: list[str], user: str) -> None:
    """SystemExit when a text in `data` holds a path of this computer or one of `secrets` (never printed)."""
    local = [(r"(?<![A-Za-z])[A-Za-z]:[\\/]", "a drive path"), (r"[\\/]Users[\\/]", "a /Users/ path"),
             (r"/home/", "a /home/ path"), (rf"[\\/]{re.escape(user)}[\\/]", "a path with the user name")]
    for where, text in _texts(data):
        for pattern, what in local:
            if re.search(pattern, text, re.IGNORECASE):
                raise SystemExit(f"refusing to save the recording: it contains {what} at {where}")
        if any(s and s in text for s in secrets):
            raise SystemExit(f"refusing to save the recording: it contains a value from .env at {where}")


def _list_models(api_key: str) -> list[str]:
    """dqvouch.llm.list_models as it should be: with google-genai 3.1 the client it makes on the fly is closed before
    the list is read ("the client has been closed"), so it is kept in a variable here."""
    client = genai.Client(api_key=api_key)
    return sorted(m.name.removeprefix("models/") for m in client.models.list()
                  if "generateContent" in (m.supported_actions or []))


def record(config: Path, env: Path, poll: float = 0.2) -> dict:
    """Runs the orders example through the real server and returns what each request the interface makes got."""
    with tempfile.TemporaryDirectory() as tmp, mock.patch("dqvouch.server.list_models", _list_models):
        app = create_app(Path(tmp) / "runs", env, config, schedule_check_seconds=None)
        client = TestClient(app, base_url="http://127.0.0.1")

        def call(method, path, body=None):
            r = client.request(method, path, json=body)
            if r.status_code >= 400:
                raise SystemExit(f"{method} {path}: {r.status_code} {r.text}")
            return r.json()

        settings = call("GET", "/api/settings")
        settings["env_file"] = ".env"
        s = settings["settings"]
        connection = call("POST", "/api/connection/test", {"database": s["database"]})
        gemini = call("POST", "/api/gemini/test", {})
        if not (connection.get("ok") and gemini.get("ok")):
            raise SystemExit(f"not ready: connection {connection}, gemini {gemini}")
        run_id = call("POST", "/api/runs", {"database": s["database"], "sql_dir": s["sql_dir"], "model": s["model"],
                                            "provider": s["provider"], "base_url": s["base_url"],
                                            "propose_on_change": s["propose_on_change"]})["id"]
        base = f"/api/runs/{run_id}"

        def run_stage(stage: str) -> dict:
            t0 = time.monotonic()
            call("POST", f"{base}/stages/{stage}", {})
            messages = []
            while True:
                job = call("GET", base)["job"]
                if job["message"] != f"{stage} finished" and (not messages or messages[-1][1] != job["message"]):
                    messages.append([round(time.monotonic() - t0, 2), job["message"]])
                if job["status"] != "running":
                    break
                time.sleep(poll)
            if job["status"] != "done":
                raise SystemExit(f"{stage} failed: {job['error']}")
            print(f"  {stage}: {time.monotonic() - t0:.0f} s", file=sys.stderr)
            return {"seconds": round(time.monotonic() - t0, 2), "messages": messages,
                    "data": call("GET", f"{base}/stages/{stage}")}

        stages = {stage: run_stage(stage) for stage in STAGES}
        tests = stages["tests"]["data"]
        # everything confirmed and unedited: each test's observed value, whatever the visitor decides later
        review = call("POST", f"{base}/stages/review", {
            "test_specifications": [{**t, "status": "confirmed"} for t in tests["test_specifications"]],
            "metric_thresholds": [{**t, "status": "confirmed"} for t in tests.get("metric_thresholds") or []],
            "undecided": []})
        stages["results"] = run_stage("results")
        export = client.get(f"{base}/export.sql").text
        data = {"version": settings["version"], "settings": settings, "connection": connection, "gemini": gemini,
                "info": call("GET", base)["info"], "stages": stages, "review": review, "export": export}
        return scrub(scrub(scrub(data, ROOT), Path(tmp)), config.resolve().parent)


def _env_values(env: Path) -> list[str]:
    values = []
    for line in env.read_text(encoding="utf-8-sig").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            values.append(line.split("=", 1)[1].strip().strip("'\""))
    return values


def main(argv=None) -> None:
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--config", default=str(ROOT / "examples" / "orders" / "dqvouch.toml"))
    parser.add_argument("--env", default=".env")
    parser.add_argument("--out", default=str(HERE / "recording.js"))
    args = parser.parse_args(argv)
    env = Path(args.env)
    data = record(Path(args.config), env)
    check_clean(data, [v for v in _env_values(env) if len(v) >= 8], getpass.getuser())
    text = "export default " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    Path(args.out).write_text(text, encoding="utf-8", newline="\n")
    print(f"saved {Path(args.out).name} ({len(text.encode()) // 1024} KB): "
          f"{len(data['stages']['tests']['data']['test_specifications'])} tests proposed, "
          f"{len(data['stages']['results']['data']['rows'])} results")


if __name__ == "__main__":
    main()
