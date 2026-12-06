"""A fresh local workspace for capturing the open example. No production data."""
import os, sys, tempfile
from pathlib import Path
from wsgiref.simple_server import make_server, WSGIRequestHandler
root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root/"Django"))
os.environ["DJANGO_SETTINGS_MODULE"] = "backend.settings"
from django.conf import settings
from django.core.wsgi import get_wsgi_application
from django.core.management import call_command
class Silent(WSGIRequestHandler):
    def log_message(self,*args):
        pass
with tempfile.TemporaryDirectory() as temp:
    settings.DATABASES["default"]["NAME"] = Path(temp)/"demo.sqlite3"
    app = get_wsgi_application()
    call_command("migrate",verbosity=0)
    with make_server("127.0.0.1", 0, app, handler_class=Silent) as server:
        print(server.server_port,flush=True)
        server.serve_forever()

