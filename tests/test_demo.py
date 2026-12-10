"""The live demo (demo/): a real run of the orders example, recorded from the server, replayed in the browser by
demo.js. What it does in a browser is checked by hand (demo/README.md); these keep the recording clean and the build
working."""

import getpass
import importlib.util
import json
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]


def _load(name):
    spec = importlib.util.spec_from_file_location(f"demo_{name}", ROOT / "demo" / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


record = _load("record")


def test_scrub_makes_the_repository_paths_relative():
    root = Path("C:/x/dqvouch-universal")
    out = record.scrub({"sql_dir": str(root / "examples" / "orders" / "sql"), "n": 3, "l": [str(root)]}, root)
    assert out["sql_dir"].replace("\\", "/") == "examples/orders/sql" and out["n"] == 3 and out["l"] == [""]


@pytest.mark.parametrize("text", ["C:\\Users\\x\\f", "/Users/x/f", "/home/x/f", "a/flavio/b", "a\\flavio\\b",
                                  "key-123456789"])
def test_check_clean_refuses_local_paths_and_secrets(text):
    with pytest.raises(SystemExit) as e:
        record.check_clean({"v": [text]}, secrets=["key-123456789"], user="flavio")
    assert "key-123456789" not in str(e.value)


def test_check_clean_accepts_the_example():  # a customer may share the user's name; the example's password is public
    record.check_clean({"user": "dqvouch", "customer": "Ana Flavio Silva"}, secrets=["key-123456789"], user="flavio")


def test_the_committed_recording_has_no_local_paths():
    text = (ROOT / "demo" / "recording.js").read_text(encoding="utf-8")
    assert text.startswith("export default ") and text.rstrip().endswith(";")
    data = json.loads(text[len("export default "):].rstrip().rstrip(";"))
    record.check_clean(data, [], getpass.getuser())
    assert set(data["stages"]) == {"context", "dimensions", "profiling", "sql_rules", "tests", "results"}
    assert data["stages"]["results"]["data"]["rows"] and data["export"].strip()
