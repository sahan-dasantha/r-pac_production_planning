"""
The Files tab: the planned jobs of each day, kept as one table row per day.

    GET /api/files/                       the days that have planned jobs
                                          [{"date": "2026-12-08", "count": 12}, ...]
    GET /api/files/<YYYY-MM-DD>/          the jobs planned on that day (View button)
    GET /api/files/<YYYY-MM-DD>/download/ the Excel file of that day (Download button)

"The day a job was planned" is the day it was first saved (Job.created_at).
Editing a plan later does not move it to another day. A job that is deleted
leaves its day; a job that is restored comes back to its original day.

Days are cut at midnight of TIME_ZONE in settings.py, so set TIME_ZONE to your
local time zone (and keep USE_TZ = True).
"""
from django.db.models import Count
from django.db.models.functions import TruncDate
from django.http import HttpResponse
from django.utils.dateparse import parse_date
from rest_framework.response import Response
from rest_framework.views import APIView

from .excel import build_jobs_workbook
from .models import Job
from .serializers import JobSerializer

XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def read_day(text):
    """'2026-12-08' -> a date, or None when it is not a real date."""
    try:
        return parse_date(text)
    except ValueError:  # looks like a date but is not one, e.g. 2026-13-45
        return None


def jobs_of_day(day):
    """Every job planned on `day`, in the order they were planned."""
    return (
        Job.objects.select_related("sales_order__batch", "created_by", "reference")
        .annotate(day=TruncDate("created_at"))
        .filter(day=day)
        .order_by("created_at", "id")
    )


class DailyFilesView(APIView):
    """Needs a login, like every other endpoint (see REST_FRAMEWORK in settings.py)."""

    def get(self, request):
        days = (
            Job.objects.annotate(day=TruncDate("created_at"))
            .values("day")
            .annotate(count=Count("id"))
            .order_by("-day")  # newest day first
        )
        return Response([{"date": d["day"].isoformat(), "count": d["count"]} for d in days])


class DailyFileView(APIView):
    """The View button: the jobs of one day as data."""

    def get(self, request, day):
        date = read_day(day)
        if date is None:
            return Response({"detail": "Use a date like 2026-12-08."}, status=400)
        jobs = list(jobs_of_day(date))
        return Response({
            "date": date.isoformat(),
            "count": len(jobs),
            "jobs": JobSerializer(jobs, many=True).data,
        })


class DailyFileDownloadView(APIView):
    """The Download button: the same jobs as an Excel file (same columns as Job plans)."""

    def get(self, request, day):
        date = read_day(day)
        if date is None:
            return Response({"detail": "Use a date like 2026-12-08."}, status=400)
        jobs = list(jobs_of_day(date))
        if not jobs:
            return Response({"detail": "No jobs were planned on this day."}, status=404)
        response = HttpResponse(build_jobs_workbook(jobs), content_type=XLSX)
        response["Content-Disposition"] = f'attachment; filename="job-plans-{date:%Y-%m-%d}.xlsx"'
        return response