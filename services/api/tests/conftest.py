import os
import sys
import tempfile

# Isolated data dir and database for the test run; must be set before importing the app.
_tmp = tempfile.mkdtemp(prefix="nh-map-test-")
os.environ.setdefault("NH_DATA_DIR", _tmp)

sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))
