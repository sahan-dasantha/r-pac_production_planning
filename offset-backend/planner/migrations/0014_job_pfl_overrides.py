from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ("planner", "0013_reference_length_reference_width"),
    ]

    operations = [
        migrations.AddField(
            model_name="job",
            name="pfl_overrides",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
