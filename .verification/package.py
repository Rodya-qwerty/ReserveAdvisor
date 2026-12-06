from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

root=Path(__file__).resolve().parent.parent
project=root/"Django"
target=root/"ReserveAdvisor-Django-updated.zip"
with ZipFile(target,"w",ZIP_DEFLATED) as archive:
    for file in sorted(project.rglob("*")):
        if not file.is_file() or any(part in (".venv","__pycache__",".git") for part in file.relative_to(project).parts):
            continue
        if file.name.startswith("reserve.sqlite3") or file.suffix in (".pyc",".log"):
            continue
        archive.write(file,Path("ReserveAdvisor-Django")/file.relative_to(project))
with ZipFile(target) as archive:
    assert archive.testzip() is None
    names=archive.namelist()
    assert "ReserveAdvisor-Django/examples/trend120.json" in names
    assert "ReserveAdvisor-Django/web/analytics.js" in names
    assert not any(".venv" in name or "reserve.sqlite3" in name for name in names)
    print(f"{target}\n{len(names)} files, {target.stat().st_size} bytes; ZIP verified")
