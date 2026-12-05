from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile
import json, os, sys, tempfile

workspace = Path(__file__).resolve().parents[1]
extension = workspace / "extension"
release = workspace / "dist" / "Quick Summary.zip"
release.parent.mkdir(exist_ok=True)
files = {file.relative_to(extension).as_posix(): file for file in extension.rglob("*") if file.is_file()}
manifest = json.loads(files["manifest.json"].read_text())
required = {manifest["background"]["service_worker"], manifest["side_panel"]["default_path"]}
for script in manifest["content_scripts"]:
    required.update(script.get("js", []))
    required.update(script.get("css", []))
required.update(manifest["icons"].values())
missing = required - files.keys()
if missing:
    sys.exit(f"Missing extension files: {', '.join(sorted(missing))}")

descriptor, name = tempfile.mkstemp(suffix=".zip", dir=release.parent)
os.close(descriptor)
temporary = Path(name)
try:
    with ZipFile(temporary, "w", compression=ZIP_DEFLATED) as bundle:
        for name, file in sorted(files.items()):
            bundle.write(file, name)
    with ZipFile(temporary) as bundle:
        assert bundle.testzip() is None
        assert set(bundle.namelist()) == set(files)
        assert all(bundle.read(name) == file.read_bytes() for name, file in files.items())
    temporary.chmod(0o640)
    temporary.replace(release)
finally:
    temporary.unlink(missing_ok=True)
print(f'Quick Summary {manifest["version"]}: {release}')
