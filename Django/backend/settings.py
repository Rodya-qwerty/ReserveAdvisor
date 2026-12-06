from pathlib import Path
import secrets

BASE = Path(__file__).resolve().parent.parent
SECRET_KEY = secrets.token_hex(40)
DEBUG = False
DATA_UPLOAD_MAX_MEMORY_SIZE = 16 * 1024 * 1024
ALLOWED_HOSTS = ["localhost", "127.0.0.1"]
ROOT_URLCONF = "backend.views"
INSTALLED_APPS = ["backend"]
DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": BASE / "reserve.sqlite3"}}
DEFAULT_AUTO_FIELD = "django.db.models.AutoField"
MIDDLEWARE = ["django.middleware.common.CommonMiddleware", "django.middleware.csrf.CsrfViewMiddleware"]
