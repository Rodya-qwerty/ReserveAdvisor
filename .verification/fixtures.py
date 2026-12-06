import json
from pathlib import Path
import sys

root=Path(__file__).resolve().parent.parent
sys.path.insert(0,str(root/"Django"))
from backend.engine import prepare
from backend.analytics import report

fixtures={}
for name,filename in (("demo","demo.json"),("large","trend120.json")):
    source=json.loads((root/"Django/examples"/filename).read_text(encoding="utf8"))
    state=prepare(source)
    fixtures[name]=dict(input=source,state=state,analytics={str(h):report(state,h) for h in (3,7,14,30)})
(root/".verification/fixtures.json").write_text(json.dumps(fixtures,ensure_ascii=False),encoding="utf8")
