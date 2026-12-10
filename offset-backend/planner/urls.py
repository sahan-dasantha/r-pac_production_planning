from django.urls import path
from rest_framework.routers import DefaultRouter
from .daily_files import DailyFileDownloadView, DailyFilesView, DailyFileView

from .report import (
    AddWorkTicketView, AllSheetRowsDeleteView, AllSheetRowView, AllSheetsReportView,
    BatchReportView, SheetRowView, SheetRowsDeleteView,
)
from .views import (
    BatchViewSet, ChangePasswordView, JobViewSet, MeView,
    ReferenceViewSet, SalesOrderViewSet,
)

router = DefaultRouter()
router.register("references", ReferenceViewSet)
router.register("batches", BatchViewSet, basename="batch")
router.register("orders", SalesOrderViewSet, basename="order")
router.register("jobs", JobViewSet, basename="job")

urlpatterns = router.urls + [
    # NEW: ALL the uploaded sheets as one table (Home tab). These must stay
    # above the "<int:pk>" addresses below; "all" is not a number, so they
    # never clash with them.
    # The uploaded sheet as a table, for the Home page
    path("batches/<int:pk>/report/", BatchReportView.as_view()),
    # NEW: edit (PATCH) or remove (DELETE) one order of an uploaded sheet
    path("batches/<int:pk>/rows/<int:order_id>/", SheetRowView.as_view()),
    # NEW: remove several orders at once ("Delete selected")
    path("batches/<int:pk>/rows/delete/", SheetRowsDeleteView.as_view()),
    # NEW: the Files tab: planned jobs of each day (list, view, download)
    path("files/", DailyFilesView.as_view()),
    path("files/<str:day>/", DailyFileView.as_view()),
    path("files/<str:day>/download/", DailyFileDownloadView.as_view()),

    path("batches/all/report/", AllSheetsReportView.as_view()),
    path("batches/all/rows/", AddWorkTicketView.as_view()),
    path("batches/all/rows/delete/", AllSheetRowsDeleteView.as_view()),
    path("batches/all/rows/<int:order_id>/", AllSheetRowView.as_view()),
    # The uploaded sheet as a table, for the Home page
    path("batches/<int:pk>/report/", BatchReportView.as_view()),
    # NEW: edit (PATCH) or remove (DELETE) one order of an uploaded sheet
    path("batches/<int:pk>/rows/<int:order_id>/", SheetRowView.as_view()),
    # NEW: remove several orders at once ("Delete selected")
    path("batches/<int:pk>/rows/delete/", SheetRowsDeleteView.as_view()),
    path("me/", MeView.as_view()),
    path("me/change-password/", ChangePasswordView.as_view()),
]