"""Package only project files, then exercise the delivered copy on a fresh DB."""
from pathlib import Path
import json
import os
import re
import subprocess
import sys
import tempfile
from urllib.parse import unquote
from zipfile import ZipFile, ZIP_DEFLATED

root=Path(__file__).resolve().parents[1]
src=root/"Django"
target=root/"ReserveAdvisor-Begemotiki.zip"
stage=root/".verification"/"verified-release.zip"
base="ReserveAdvisor-Begemotiki"
allow={"backend","web","examples","defense","manage.py","requirements.txt","README.md","TEAM.md","Start_Windows.cmd",".gitignore"}
for md in [root/"README.md",src/"README.md",src/"TEAM.md",src/"examples/proverka/README.md",*sorted((src/"defense").glob("*.md"))]:
    for ref in re.findall(r"!?\[[^\]]*\]\(([^)]+)\)",md.read_text(encoding="utf8")):
        if ref.startswith(("http:","https:","#")):continue
        path=(md.parent/unquote(ref.split("#")[0])).resolve()
        assert path.exists(),(md,ref)
    print("Links verified:",md.relative_to(root))
with ZipFile(stage,"w",ZIP_DEFLATED) as z:
    for file in sorted(src.rglob("*")):
        rel=file.relative_to(src)
        if rel.parts[0] not in allow or "__pycache__" in rel.parts or not file.is_file():continue
        if file.suffix in {".pyc",".sqlite3",".log"}:continue
        if file.name.startswith("~$"):continue
        if file.name.startswith(".") and file.name!=".gitignore":continue
        z.write(file,base+"/"+rel.as_posix())
with tempfile.TemporaryDirectory() as temp, ZipFile(stage) as z:
    assert z.testzip() is None
    for name in ("defense/ReserveAdvisor.pptx","defense/ReserveAdvisor.pdf","defense/Demo.webm","defense/Demo.mp4","defense/Файлы-для-проверки.zip","examples/proverka/04-vmeste/orders.txt","defense/Как-работает.md","defense/Речь.md","examples/import/fields.txt","Start_Windows.cmd"):
        assert base+"/"+name in z.namelist()
    z.extractall(temp)
    clean=Path(temp)/base
    py=src/".venv/Scripts/python.exe"
    env={**os.environ,"PYTHONIOENCODING":"utf-8"}
    def run(*args):
        return subprocess.run([str(x) for x in args],cwd=clean,check=True,timeout=100,env=env,capture_output=True).stdout.decode("utf8",errors="replace")
    assert not (clean/"reserve.sqlite3").exists()
    run(py,"manage.py","migrate","--noinput")
    assert (clean/"reserve.sqlite3").exists()
    print(run(py,"manage.py","check").strip())
    print(run(py,"manage.py","test","backend").strip())
    print(run("node","web/test.js").splitlines()[-1])
    print(f"ZIP OK; {len(z.namelist())} files; {stage.stat().st_size} bytes")


stage.replace(target)
