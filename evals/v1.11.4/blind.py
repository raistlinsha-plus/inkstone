"""Reuse the previous release's masked grading and transport accounting."""
import runpy
import sys
from pathlib import Path

root = Path(__file__).resolve().parent
previous = root.parent / "v1.11.3" / "blind.py"
review = runpy.run_path(str(previous))["run"]
review.__globals__["registry"] = {"new": root / "questions.json"}
if __name__ == "__main__":
    review(sys.argv[1], Path(sys.argv[2]))
