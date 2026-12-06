from django.db import models


class Workspace(models.Model):
    version = models.IntegerField(default=1)
    state = models.JSONField()
    filename = models.CharField(max_length=255, default="demo.json")
    updated = models.DateTimeField(auto_now=True)


class Event(models.Model):
    version = models.IntegerField(unique=True)
    details = models.JSONField()
