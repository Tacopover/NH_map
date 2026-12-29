"""Paths and settings (override with environment variables)."""
import os

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
DATA_DIR = os.path.abspath(os.environ.get("NH_DATA_DIR", os.path.join(ROOT, "data")))
UPLOAD_DIR = os.path.join(DATA_DIR, "uploads")
FILES_DIR = os.path.join(DATA_DIR, "files")  # served at /files
DATABASE_URL = os.environ.get("NH_DATABASE_URL", f"sqlite:///{os.path.join(DATA_DIR, 'nh-map.sqlite')}")
FRAG_CONVERTER = os.environ.get("NH_FRAG_CONVERTER", os.path.join(ROOT, "tools", "frag", "ifc-to-frag.mjs"))
NODE = os.environ.get("NH_NODE", "node")
MAX_UPLOAD_BYTES = int(os.environ.get("NH_MAX_UPLOAD_MB", "1024")) * 1024 * 1024


def viewer_converter_installed() -> bool:
    """Whether `npm install` was run for the converter that makes the viewer files."""
    return os.path.isdir(os.path.join(os.path.dirname(FRAG_CONVERTER), "node_modules", "@thatopen", "fragments"))


for d in (UPLOAD_DIR, FILES_DIR):
    os.makedirs(d, exist_ok=True)


def model_files_dir(model_id: str) -> str:
    return os.path.join(FILES_DIR, "models", model_id)


def model_files_url(model_id: str) -> str:
    return f"/files/models/{model_id}"


def upload_path(model_id: str) -> str:
    return os.path.join(UPLOAD_DIR, f"{model_id}.ifc")
