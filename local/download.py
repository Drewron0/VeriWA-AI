"""Install the pinned multilingual speech model once, outside git."""
import hashlib
import shutil
from pathlib import Path
from urllib.request import urlopen

target = Path(__file__).resolve().parents[1] / ".local-models" / "small"
target.mkdir(parents=True, exist_ok=True)
revision = "536b0662742c02347bc0e980a01041f333bce120"
for name in ("config.json", "tokenizer.json", "vocabulary.txt", "model.bin"):
    path = target / name
    temp = target / (name + ".part")
    if not path.exists():
        url = f"https://huggingface.co/Systran/faster-whisper-small/resolve/{revision}/{name}"
        with urlopen(url, timeout=90) as response, temp.open("wb") as out:
            shutil.copyfileobj(response, out)
        if name == "model.bin":
            with temp.open("rb") as source:
                if hashlib.file_digest(source, "sha256").hexdigest() != "3e305921506d8872816023e4c273e75d2419fb89b24da97b4fe7bce14170d671":
                    raise ValueError("Invalid speech model digest")
        temp.replace(path)
    print(name, path.stat().st_size, flush=True)
