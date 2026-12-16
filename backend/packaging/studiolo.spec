# PyInstaller one-folder build of the backend sidecar. Run through build.ps1, never directly:
# it builds the frontend first and checks the version pin.
from pathlib import Path

from PyInstaller.utils.hooks import collect_data_files, collect_submodules, copy_metadata

HERE = Path(SPECPATH)  # noqa: F821 (injected by PyInstaller)
BACKEND = HERE.parent
FRONTEND_BUILD = BACKEND.parent / "frontend" / "dist"
if not (FRONTEND_BUILD / "index.html").is_file():
    raise SystemExit(f"frontend not built: {FRONTEND_BUILD} (run build.ps1)")

hiddenimports = (
    collect_submodules("studiolo")  # action modules are registered by import
    + collect_submodules("keyring.backends")  # keyring picks a backend by entry point at runtime
    + collect_submodules("uvicorn")  # uvicorn imports its loops/protocols by string
    + collect_submodules("pydantic_ai.providers")
    + ["numpy", "onnxruntime", "tokenizers"]  # the tool finder imports them by name
)
datas = [
    (str(FRONTEND_BUILD), "frontend_dist"),
    (str(BACKEND / "src" / "studiolo" / "storage" / "migrations"), "studiolo/storage/migrations"),
    # System agents, skills, tool guides and the tool index are read from disk next to the code.
    (str(BACKEND / "src" / "studiolo" / "system"), "studiolo/system"),
    # Libraries read their own version/entry points through importlib.metadata at import time.
    *copy_metadata("studiolo", recursive=True),
    *collect_data_files("genai_prices"),
    *collect_data_files("trafilatura"),  # settings.cfg: the page reader fails without it
    *collect_data_files("docx"),  # python-docx's blank document and its default parts
    # `studiolo doctor` (run by smoke.ps1 on the built sidecar) fails if any of these is missing.
]

a = Analysis(  # noqa: F821
    [str(HERE / "entry.py")],
    pathex=[str(BACKEND / "src")],
    datas=datas,
    hiddenimports=hiddenimports,
    # tokenizers only needs huggingface_hub to download, and the app has its own pinned download.
    excludes=["tkinter", "pytest", "huggingface_hub", "hf_xet"],
)
# python-docx ships an unpacked copy of its blank template that nothing reads. It holds a file
# named [Content_Types].xml, and build.ps1 cannot hash a path with square brackets.
a.datas = [entry for entry in a.datas if "default-docx-template" not in entry[0]]
pyz = PYZ(a.pure)  # noqa: F821
exe = EXE(  # noqa: F821
    pyz, a.scripts, [], exclude_binaries=True, name="studiolo", console=True,
)
coll = COLLECT(exe, a.binaries, a.datas, name="studiolo")  # noqa: F821
