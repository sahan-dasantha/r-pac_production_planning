# R-PAC Production Planning - Delivery Dates

A planning tool for the 7-K printing machine. It has two parts:

1. **Planner helper (Python, in `ASP/`)** - reads the job list from Excel and uses
   the clingo solver to decide which day each job is printed. Priorities, daily
   capacity (80,000 clicks) and coded/uncoded blanket changes are all handled here.
2. **Dashboard (React + Vite, in the main folder)** - shows orders, the schedule
   and the plan made by the helper.

```
Inputs.xlsx -> run_7k.py (+ sevenk_rules.lp) -> planner_api.py -> React dashboard
```

## What is in the folders

| Path | What it does |
| --- | --- |
| `ASP/run_7k.py` | Reads and checks the Excel file, calls clingo, builds the plan |
| `ASP/sevenk_rules.lp` | The planning rules (capacity, urgency, blanket changes) |
| `ASP/planner_api.py` | Small web server (Flask) between the dashboard and the planner |
| `ASP/planner_preview.html` | A simple preview page served by the helper |
| `src/` | The React dashboard |

## Setup (one time)

You need Python 3 and Node.js installed.

**Planner helper**

```
cd ASP
py -m pip install -r requirements.txt
```

**Dashboard**

```
npm install
```

## Put your data in place

Copy the planner's Excel file into the `ASP` folder and name it `Inputs.xlsx`
(sheet name `Sheet1`). This file holds real customer data, so it is not stored
on GitHub.

## Run it

Open two terminals.

**Terminal 1 - planner helper** (keep it open while you use the dashboard):

```
cd ASP
py planner_api.py
```

**Terminal 2 - dashboard:**

```
npm run dev
```

Open the address that `npm run dev` prints (usually http://localhost:5173) and
press the plan button on the Delivery dates page.

You can also run the planner without the dashboard:

```
cd ASP
py run_7k.py
```

This saves a new file, `Inputs_planned.xlsx`. Your original Excel file is never changed.

## Good to know

- The solver stops after 60 seconds (`TIME_LIMIT_SECONDS` in `run_7k.py`). The plan
  then says it is the best found so far, not proven best.
- Jobs with more than 80,000 clicks are marked "Needs decision" and are not planned.
- The planner prints a warning when TOTAL CLICKS in the sheet does not match
  Quantity / UP PLAN x COLOURS. Please check those cells.
- Settings (capacity, priorities, column names) are at the top of `ASP/run_7k.py`.
