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
import batch_db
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

@app.route("/api/batches/preview", methods=["POST"])
def preview_batch():
    file = request.files.get("file")
    if not file:
        return jsonify({"error": "Choose an Excel file."}), 400
    try:
        columns, rows = batch_db.read_sheet(file.read())
    except ValueError as problem:
        return jsonify({"error": str(problem)}), 400
    except Exception:
        app.logger.exception("Preview failed")
        return jsonify({"error": "Could not read that file. Use an .xlsx file."}), 400
    return jsonify({"filename": file.filename, "columns": columns, "rows": rows})
# The plan routes (/api/plan ...) come back in Part 5, when the ASP rules are ready.

@app.route("/api/batches", methods=["GET", "POST"])
def batches():
    if request.method == "GET":
        return jsonify({"batches": batch_db.list_batches()})
    file = request.files.get("file")
    if not file:
        return jsonify({"error": "Choose an Excel file."}), 400
    try:
        return jsonify({"batch_id": batch_db.add_batch(file.filename, file.read())})
    except ValueError as problem:
        return jsonify({"error": str(problem)}), 400
    except Exception:
        app.logger.exception("Upload failed")
        return jsonify({"error": "Could not read that file. Use an .xlsx file."}), 400


@app.route("/api/batches/<int:batch_id>", methods=["GET", "DELETE"])
def batch(batch_id):
    if request.method == "DELETE":
        batch_db.delete_batch(batch_id)
        return jsonify({"ok": True})
    found = batch_db.get_batch(batch_id)
    if not found:
        return jsonify({"error": "That sheet was not found."}), 404
    return jsonify(found)


@app.route("/api/batches/<int:batch_id>/rows", methods=["POST"])
def batch_rows(batch_id):
    cells = (request.get_json(silent=True) or {}).get("cells")
    if not isinstance(cells, list) or not any(c != "" for c in cells):
        return jsonify({"error": "Fill in the work ticket first."}), 400
    batch_db.add_row(batch_id, cells)
    return jsonify({"ok": True})
@app.route("/api/batches/selected", methods=["POST"])
def save_selected():
    body = request.get_json(silent=True) or {}
    if not body.get("rows"):
        return jsonify({"error": "Tick at least one order."}), 400
    return jsonify({"batch_id": batch_db.save_rows(
        body.get("filename"), body.get("columns"), body.get("rows"))})

if __name__ == "__main__":
    reference_db.setup_tables()
    batch_db.setup_table()
    print("Planner helper running on http://127.0.0.1:5001")
    app.run(host="127.0.0.1", port=5001, threaded=True)