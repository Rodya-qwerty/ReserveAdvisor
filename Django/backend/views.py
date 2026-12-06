import csv
import json
import subprocess
from django.conf import settings
from django.db import transaction
from django.http import JsonResponse, HttpResponse
from django.urls import path, re_path
from django.views.static import serve
from django.views.decorators.csrf import ensure_csrf_cookie
from .models import Workspace, Event
from .engine import prepare, change, export, check
from .analytics import report, lookup
from .importers import preview

BASE = settings.BASE
ACTIONS = {"requests/save":"request","warehouse":"warehouse","reservations/cancel":"cancel","import":"import"}


@ensure_csrf_cookie
def home(request):
    return serve(request,"index.html",document_root=BASE/"web")


def initial():
    return prepare(json.loads((BASE/"examples/demo.json").read_text(encoding="utf8")))


def snapshot(w):
    return dict(version=w.version,state=w.state,filename=w.filename,updatedAt=w.updated.isoformat(),
                events=[e.details for e in Event.objects.filter(version__lte=w.version).order_by("-version")[:100]])


def download(data):
    response = HttpResponse(content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = 'attachment; filename="materials.csv"'
    response.write("\ufeff")
    writer = csv.writer(response)
    units = "consumed_units" if data["source"] == "history" else "planned_units"
    writer.writerow(["date_utc","material",units,"current_stock","current_free","undated_requests_total"])
    for m in data["materials"]:
        code = m["code"]
        if code.lstrip().startswith(("=","+","-","@")):
            code = "'"+code
        for day,n in zip(data["dates"] or [""],m["values"] or [""]):
            writer.writerow([day,code,n,m["stock"],m["free"],data["missing"]])
    return response


def api(request,route):
    try:
        w,_ = Workspace.objects.get_or_create(pk=1,defaults={"state":initial})
        if request.method == "GET":
            if request.GET.get("version",str(w.version)) != str(w.version):
                return JsonResponse({"error":"Обновите данные"},status=409)
            if route=="materials.csv":
                return download(report(w.state))
            getters = {"workspace":lambda:snapshot(w),"version":lambda:dict(version=w.version),
                       "session":lambda:dict(mode="demo",user=dict(username="Диспетчер",role="admin")),
                       "assistant/status":lambda:dict(generative=False,provider="local"),
                       "export":lambda:export(w.state),
                       "sample":lambda:json.loads((BASE/"examples/trend120.json").read_text(encoding="utf8")),
                       "analytics":lambda:report(w.state, int(request.GET.get("horizon", "7")))}
            if route == "sample.json":
                response = HttpResponse((BASE/"examples/trend120.json").read_bytes(),
                                        content_type="application/json; charset=utf-8")
                response["Content-Disposition"] = 'attachment; filename="trend120.json"'
                return response
            return JsonResponse(getters[route]())
        check(request.method=="POST" and request.content_type=="application/json")
        body = json.loads(request.body)
        check(isinstance(body,dict))
        if body.get("version")!=w.version:
            return JsonResponse({"error":"Версия изменилась. Обновите страницу."},status=409)
        if route=="import/preview":
            return JsonResponse(preview(body.get("files")))
        if route=="assistant":
            q = body.get("question","")
            check(isinstance(q,str) and len(q)<=1000)
            answer = None if body.get("intent") else lookup(w.state,q)
            if answer is None:
                proc = subprocess.run(["node",str(BASE/"web/server/run.js")],
                    input=json.dumps([snapshot(w),body]),capture_output=True,encoding="utf8",timeout=8,check=True)
                answer = json.loads(proc.stdout)
                check("error" not in answer,answer.get("error"))
            return JsonResponse(dict(answer,version=w.version))
        action = ACTIONS[route]
        previous = w.state["free"].copy()
        prior = {r["id"] for r in w.state["requests"] if r["status"]=="reserved"}
        w.state = change(w.state,action,body)
        if action=="import":
            w.filename = str(body.get("filename","data.json"))[:255]
        key = body.get("draft",{}).get("id") if action=="request" else body.get("id")
        active = [r["id"] for r in w.state["requests"] if r["status"]=="reserved"]
        with transaction.atomic():
            if not Workspace.objects.filter(pk=1,version=w.version).update(version=w.version+1):
                return JsonResponse({"error":"Конфликт версий"},status=409)
            w.version += 1
            w.save()
            details = dict(version=w.version,at=w.updated.isoformat(),actor="Диспетчер",action=action,
                filename=w.filename,reserved=len(active),id=key,mode=body.get("mode"),step=body.get("step"),
                reason=str(body.get("reason",""))[:500],newIds=[k for k in active if k not in prior],
                status=next((r["status"] for r in w.state["requests"] if r["id"]==key),None))
            details["materialChanges"] = [
                dict(code=k,before=previous.get(k,0),after=n)
                for k,n in w.state["free"].items() if previous.get(k)!=n]
            Event.objects.create(version=w.version,details=details)
        return JsonResponse(snapshot(w))
    except (KeyError,ValueError,TypeError,OverflowError) as exc:
        return JsonResponse({"error":str(exc)},status=422)
    except (OSError,subprocess.SubprocessError):
        return JsonResponse({"error":"Для расширенного режима нужен Node.js 24"},status=503)


urlpatterns = [path("",home),path("api/<path:route>",api),
    re_path(r"^(?P<path>[\w.-]+\.(?:css|js)|assets/[\w.-]+\.webp)$",serve,{"document_root":BASE/"web"})]
