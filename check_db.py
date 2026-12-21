from django.apps import apps

print(f"{'model':45} {'sqlite':>8} {'postgres':>9}")
bad = 0
for model in apps.get_models():
    try:
        old = model.objects.using("sqlite").count()
    except Exception:
        old = None  # no such table in the old file
    new = model.objects.using("default").count()
    flag = "" if old in (None, new) else "  <-- DIFFERENT"
    bad += bool(flag)
    print(f"{model._meta.label:45} {old if old is not None else '-':>8} {new:>9}{flag}")
print("\nAll counts match" if not bad else f"\n{bad} model(s) differ")
