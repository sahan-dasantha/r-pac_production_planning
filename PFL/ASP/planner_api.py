"""
planner_api.py  -  the helper program between the dashboard and the database (PFL)

Start it with:   py planner_api.py
It runs on port 5001.

Addresses for the dashboard:
  GET    /api/health       -> {"ok": true}
  GET    /api/machines     -> the printing machines (R1 to R7) and their colour limits
  GET    /api/references   -> all references
  POST   /api/references   -> add or change one reference
  DELETE /api/references   -> delete one reference  {"reference": "..."}
"""

from flask import Flask, jsonify, request

import reference_db

app = Flask(__name__)


@app.after_request
def allow_dashboard(response):
    """Lets the React dashboard (another address on the same laptop) call this helper."""
    response.headers["Access-Control-Allow-Origin"] = "*"
    response.headers["Access-Control-Allow-Headers"] = "Content-Type"
    response.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
    return response


@app.route("/api/health")
def health():
    return jsonify({"ok": True})


@app.route("/api/machines")
def machines():
        return jsonify({"machines": reference_db.list_machines(),
                    "cut_types": reference_db.CUT_TYPES})


@app.route("/api/references", methods=["GET", "POST", "DELETE", "OPTIONS"])
def references():
    if request.method == "OPTIONS":
        return ("", 204)
    if request.method == "GET":
        return jsonify({"references": reference_db.list_references()})

    body = request.get_json(silent=True) or {}
    if request.method == "POST":
        try:
            return jsonify(reference_db.save_reference(
                body.get("reference"), body.get("brand"),
                body.get("front_colours"), body.get("back_colours"),
                body.get("length_mm"), body.get("ups"),
                body.get("cut_type"), body.get("oven_minutes")))
        except ValueError as problem:
            return jsonify({"error": str(problem)}), 400

    if reference_db.delete_reference(body.get("reference")):
        return jsonify({"deleted": str(body.get("reference")).strip()})
    return jsonify({"error": "That reference is not in the table."}), 404


# The plan routes (/api/plan ...) come back in Part 5, when the ASP rules are ready.

if __name__ == "__main__":
    reference_db.setup_tables()
    print("Planner helper running. Open http://127.0.0.1:5001/api/machines to test.")
    print("Keep this window open while you use the dashboard. Press Ctrl+C to stop.")
    app.run(host="127.0.0.1", port=5001, threaded=True)