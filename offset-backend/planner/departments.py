"""
OFFSET and PFL use the same pages and code, but each sees only its own data.

The frontend sends the header "X-Department". HasDepartment checks that the
user belongs to that group and remembers it for this request. The model
managers below then limit every query to that department.

Outside an API request (admin, management commands) nothing is filtered.
"""
from contextvars import ContextVar

from django.db import models
from rest_framework.permissions import BasePermission

DEPARTMENTS = ("OFFSET", "PFL")
DEFAULT = "OFFSET"

_active = ContextVar("department", default=None)


def current():
    return _active.get() or DEFAULT


def activate(name):
    return _active.set(name)


def scoped_manager(path):
    """A manager that filters on `path` while a department is active."""
    class DepartmentManager(models.Manager):
        def get_queryset(self):
            qs = super().get_queryset()
            name = _active.get()
            return qs.filter(**{path: name}) if name else qs

    return DepartmentManager()


class DepartmentMiddleware:
    """Forgets the department when the request is over."""

    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        token = _active.set(None)
        try:
            return self.get_response(request)
        finally:
            _active.reset(token)


class HasDepartment(BasePermission):
    message = "This account is not authorized for this department."

    def has_permission(self, request, view):
        name = request.headers.get("X-Department", DEFAULT).strip().upper()
        if name not in DEPARTMENTS or not request.user.groups.filter(name=name).exists():
            return False
        activate(name)
        return True