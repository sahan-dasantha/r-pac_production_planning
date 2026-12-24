"""
monte_carlo_7k.py  -  Monte Carlo simulation of the 7-K plan

What it does:
  1. Reads the plan that the planner made (last_plan.json)
  2. Replays the same plan RUNS times (default 1,000) with random machine
     speed, breakdowns and blanket-change time
  3. For each job, counts how often it is printed on its planned day
  4. Saves the answer in monte_carlo_7k.json

Run (after pressing "Run planner" at least once):   py monte_carlo_7k.py
"""

import json
import random
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

BASE_DIR = Path(__file__).parent
PLAN_FILE = BASE_DIR / "last_plan.json"
OUT_FILE = BASE_DIR / "monte_carlo_7k.json"

# =====================================================================
# SETTINGS  -  ASSUMPTIONS for now. Replace with real data later.
# =====================================================================
RUNS = 1000                 # how many times the plan is replayed
SEED = 2026                 # same seed = same answer every time (repeatable)
CONFIDENCE = 0.90           # "date we are 90% sure about"

SHIFT_CAPACITY = 40000      # planned clicks per shift
SPEED_LOW, SPEED_MODE, SPEED_HIGH = 0.80, 1.00, 1.30   # share of 40,000 clicks per shift
                            # high 1.30 = best real shift (51,904 clicks); low 0.80 is still an assumption

BREAKDOWN_CHANCE = 0.02             # about 9 breakdowns in about 480 shifts (HP 7K breakdown log)
BREAKDOWN_LOSS = (0.45, 0.90, 1.70) # share of a shift lost: low, most likely, high (5.5 h to 20 h of a 12 h shift)

BLANKET_LOSS = (1700, 2500, 3300)   # clicks of time lost; 45 min = 2,500 is real, low and high are my guess
EXTRA_DAYS = 6              # days after the plan, in case jobs run late
WORKING_SUNDAY = False


# =====================================================================
# HELPERS
# =====================================================================

def working_dates(count, start):
    """Real dates for day 1, 2, 3 ... (Sundays skipped), same as run_7k.py."""
    dates, d = [], start
    while len(dates) < count:
        if WORKING_SUNDAY or d.weekday() != 6:
            dates.append(d)
        d += timedelta(days=1)
    return dates


def shift_capacity(rng):
    """Clicks the machine really prints in ONE shift (random)."""
    speed = rng.triangular(SPEED_LOW, SPEED_HIGH, SPEED_MODE)
    capacity = SHIFT_CAPACITY * speed
    if rng.random() < BREAKDOWN_CHANCE:
                capacity -= speed * SHIFT_CAPACITY * rng.triangular(
                     BREAKDOWN_LOSS[0], BREAKDOWN_LOSS[2], BREAKDOWN_LOSS[1])
    return capacity


def one_run(jobs, last_material, max_day, rng):
    """Replays the plan once. Returns {SO: day number when printing is finished}."""
    slot = 0                         # shift number: 0 = day 1 A, 1 = day 1 B, 2 = day 2 A ...
    remaining = shift_capacity(rng)  # clicks still free in the current shift
    previous = last_material.upper()
    finish = {}

    for job in jobs:
        # A job never starts before its planned day
        first_slot = (job["plan_day"] - 1) * 2
        if slot < first_slot:
            slot = first_slot
            remaining = shift_capacity(rng)

        # Blanket change: only from UNCOATED to COATED
        if previous == "UNCOATED" and job["material"].upper() == "COATED":
            remaining -= rng.triangular(BLANKET_LOSS[0], BLANKET_LOSS[2], BLANKET_LOSS[1])
        previous = job["material"].upper()

        work = job["clicks"]
        while work > 0:
            if remaining <= 0:
                slot += 1
                remaining = shift_capacity(rng) + min(remaining, 0)  # a time deficit carries over
                continue
            used = min(work, remaining)
            work -= used
            remaining -= used

        finish[job["so"]] = min(slot // 2 + 1, max_day)
    return finish


# =====================================================================
# MAIN
# =====================================================================

def main():
    if not PLAN_FILE.exists():
        print("last_plan.json not found. Press 'Run planner' in the dashboard first.")
        return

    plan = json.loads(PLAN_FILE.read_text(encoding="utf-8"))
    start = date.fromisoformat(plan["meta"]["start_date"])
    last_material = plan["meta"]["last_material"]

    jobs = [j for j in plan["jobs"] if j["status"] == "planned"]
    jobs.sort(key=lambda j: (j["plan_day"], j["order_in_day"]))
    if not jobs:
        print("There are no planned jobs to simulate.")
        return

    max_day = max(j["plan_day"] for j in jobs) + EXTRA_DAYS
    dates = working_dates(max_day, start)

    rng = random.Random(SEED)
    counts = {j["so"]: Counter() for j in jobs}
    for _ in range(RUNS):
        for so, day in one_run(jobs, last_material, max_day, rng).items():
            counts[so][day] += 1

    results = []
    for j in jobs:
        c = counts[j["so"]]

        # chance of being finished by each day (adds up day by day)
        cumulative, running = {}, 0
        for day in range(1, max_day + 1):
            running += c[day]
            cumulative[day] = running / RUNS

        # recommended day = first day where the chance reaches 90%
        rec = next((d for d in range(1, max_day + 1) if cumulative[d] >= CONFIDENCE), max_day)

        # three days: one before, recommended, one after
        # (if the recommended day is day 1, there is no day before, so we show day 1, 2, 3)
        first = min(max(1, rec - 1), max_day - 2)
        three = [first, first + 1, first + 2]

        results.append({
            "so": j["so"],
            "planned_date": j["plan_date"],
            "chances": [
                {"date": dates[d - 1].isoformat(),
                 "chance": round(cumulative[d] * 100),
                 "recommended": d == rec}
                for d in three
            ],
        })

    output = {
        "settings": {"runs": RUNS, "seed": SEED, "confidence": CONFIDENCE,
                     "note": "Machine behaviour numbers are assumptions, not factory data."},
        "jobs": results,
    }
    OUT_FILE.write_text(json.dumps(output, indent=2), encoding="utf-8")

    print(f"{RUNS} runs finished. Saved: {OUT_FILE.name}\n")
    for r in results:
        parts = [f"{x['date']} {x['chance']}%" + (" (recommended)" if x["recommended"] else "")
                 for x in r["chances"]]
        print(f"{r['so']:<16}" + "   |   ".join(parts))

if __name__ == "__main__":
    main()