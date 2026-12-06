from pathlib import Path
from shutil import copyfile
from zipfile import ZIP_DEFLATED, ZipFile
import hashlib,json
root=Path(__file__).resolve().parents[1]
s=root/"Django"
defense=s/"defense"
kit=s/"examples"/"proverka"
temp=root/".verification"
for ext in ["mp4","webm"]:
    video=temp/("smooth."+ext)
    assert video.stat().st_size>500_000
    copyfile(video,defense/("Demo."+ext))
bundle=defense/"Файлы-для-проверки.zip"
with ZipFile(bundle,"w",ZIP_DEFLATED) as z:
    for file in sorted(kit.rglob("*")):
        if file.is_file():
            z.write(file,file.relative_to(kit))
with ZipFile(bundle) as z:
    assert z.testzip() is None
    assert len(z.namelist())==9
    for file in kit.rglob("*"):
        if file.is_file(): assert z.read(file.relative_to(kit).as_posix())==file.read_bytes()
for p in [root/"README.md",s/"README.md"]:
    pre="Django/" if p==root/"README.md" else ""
    t=p.read_text(encoding="utf8").replace(f"[Скринкаст]({pre}defense/Demo.webm)",f"[Скринкаст с курсором, MP4]({pre}defense/Demo.mp4)")
    heading="## Загрузка своих данных"
    extra=(f"**Для проверки на ноутбуке** скачайте [архив с шестью сценариями]({pre}defense/Файлы-для-проверки.zip) "
           f"или откройте [инструкцию с ожидаемыми результатами]({pre}examples/proverka/README.md). "
           "Для первого показа достаточно файла `01-demo.json`. Для совместного импорта выделите три файла в папке `04-vmeste`.")
    if extra not in t:t=t.replace(heading,heading+"\n\n"+extra)
    p.write_text(t,encoding="utf8")
for p in [defense/"Как-работает.md",defense/"Речь.md"]:
    t=p.read_text(encoding="utf8").replace("(Demo.webm)","(Demo.mp4)")
    lines=t.splitlines()
    extra="Чтобы повторить действия из ролика, [скачайте файлы для проверки](Файлы-для-проверки.zip). Для загрузки трёх форматов выберите все файлы из папки `04-vmeste`."
    if extra not in t:
        i=next(i for i,l in enumerate(lines) if "(Demo.mp4)" in l)
        lines[i+1:i+1]=["",extra]
    p.write_text("\n".join(lines)+"\n",encoding="utf8")
print("Verified both video copies and",len(list(f for f in kit.rglob('*') if f.is_file())),"kit entries.")

