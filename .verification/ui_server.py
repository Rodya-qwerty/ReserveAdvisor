import os
from pathlib import Path
import sys

root = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(root / "Django"))
os.environ["DJANGO_SETTINGS_MODULE"] = "backend.settings"
from django.conf import settings
settings.DATABASES["default"]["NAME"] = root / ".verification" / "ui.sqlite3"
import django
django.setup()
from django.core.management import call_command
call_command("migrate", verbosity=0)
call_command("runserver", "127.0.0.1:8001", use_reloader=False, verbosity=0)
