from django.urls import path
from rest_framework.routers import DefaultRouter

from .report import BatchReportView, SheetRowView, SheetRowsDeleteView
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
    # The uploaded sheet as a table, for the Home page
    path("batches/<int:pk>/report/", BatchReportView.as_view()),
    # NEW: edit (PATCH) or remove (DELETE) one order of an uploaded sheet
    path("batches/<int:pk>/rows/<int:order_id>/", SheetRowView.as_view()),
    # NEW: remove several orders at once ("Delete selected")
    path("batches/<int:pk>/rows/delete/", SheetRowsDeleteView.as_view()),
    path("me/", MeView.as_view()),
    path("me/change-password/", ChangePasswordView.as_view()),
]