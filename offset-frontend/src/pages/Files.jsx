import { useEffect, useState } from "react";
import { downloadDayExcel, getDayJobs, listDays } from "../api/files";
import { errorMessage } from "../utils/errors";
import "./MainSheet.css"; // .page-head and .table-scroll
import "./Files.css";

const plural = (n, word) =>
  `${n.toLocaleString("en-US")} ${word}${n === 1 ? "" : "s"}`;

// "2026-12-08" -> "Tuesday, 8 December 2026". The parts are read by hand,
// because new Date("2026-12-08") is UTC and can show the day before.
function dayText(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
}

/**
 * The Files tab: one row per day that has planned jobs.
 * View opens that day's jobs in a popup; Download saves them as an Excel file.
 */
export default function Files() {
  const [days, setDays] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [viewing, setViewing] = useState(null); // the date shown in the popup
  const [downloading, setDownloading] = useState(null); // the date being downloaded

  // ---------- Load the list of days once ----------
  useEffect(() => {
    let cancelled = false;
    listDays()
      .then((list) => {
        if (!cancelled) setDays(list);
      })
      .catch(() => {
        if (!cancelled) setError("Could not load the files. Please try again.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // ---------- Download the Excel file of one day ----------
  async function handleDownload(date) {
    setDownloading(date);
    setError("");
    try {
      const { blob, filename } = await downloadDayExcel(date);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("Could not download the file. Please try again.");
    } finally {
      setDownloading(null);
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Files</h2>
          <p className="page-sub">The jobs planned on each day.</p>
        </div>
      </div>

      {error && (
        <div className="error" role="alert" style={{ marginBottom: 16 }}>
          {error}
        </div>
      )}

      <table className="files-table">
        <thead>
          <tr>
            <th>Date</th>
            <th>View</th>
            <th>Download</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => (
            <tr key={d.date}>
              <td>
                {dayText(d.date)}
                <div className="edit-hint">{plural(d.count, "job")}</div>
              </td>
              <td>
                <button
                  className="secondary"
                  onClick={() => setViewing(d.date)}
                >
                  View
                </button>
              </td>
              <td>
                <button
                  className="secondary"
                  onClick={() => handleDownload(d.date)}
                  disabled={downloading === d.date}
                >
                  {downloading === d.date ? "Preparing..." : "Download"}
                </button>
              </td>
            </tr>
          ))}
          {!loading && days.length === 0 && !error && (
            <tr>
              <td colSpan="3" className="empty">
                No jobs have been planned yet. Plan orders on the Plan orders
                tab and each day's jobs will appear here.
              </td>
            </tr>
          )}
          {loading && (
            <tr>
              <td colSpan="3" className="empty">
                Loading...
              </td>
            </tr>
          )}
        </tbody>
      </table>

      {viewing && (
        <DayJobsDialog
          date={viewing}
          onClose={() => setViewing(null)}
          onDownload={() => handleDownload(viewing)}
          downloading={downloading === viewing}
        />
      )}
    </>
  );
}

/** The popup with the jobs of one day. */
function DayJobsDialog({ date, onClose, onDownload, downloading }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    getDayJobs(date)
      .then((d) => {
        if (!cancelled) setData(d);
      })
      .catch((err) => {
        if (!cancelled) setError(errorMessage(err, "Could not load the jobs"));
      });
    return () => {
      cancelled = true;
    };
  }, [date]);

  // Escape closes the popup.
  useEffect(() => {
    const onKey = (e) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        className="modal files-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Jobs planned on ${dayText(date)}`}
      >
        <h2>{dayText(date)}</h2>
        <p className="page-sub">
          {data ? `${plural(data.count, "job")} planned` : "Loading..."}
        </p>

        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}

        {data && (
          <div className="table-scroll">
            <table className="files-jobs">
              <thead>
                <tr>
                  <th>SO Number</th>
                  <th>Reference</th>
                  <th>Customer</th>
                  <th className="num">Quantity</th>
                  <th className="num">UPs</th>
                  <th className="num">Colours</th>
                  <th className="num">Sides</th>
                  <th className="num">Total clicks</th>
                  <th>Machine</th>
                </tr>
              </thead>
              <tbody>
                {data.jobs.map((j) => (
                  <tr key={j.id}>
                    <td>{j.so_number}</td>
                    <td className="ref">{j.reference_name}</td>
                    <td>{j.customer}</td>
                    <td className="num">
                      {j.quantity.toLocaleString("en-US")}
                    </td>
                    <td className="num">{j.ups}</td>
                    <td className="num">{j.colours}</td>
                    <td className="num">{j.sides}</td>
                    <td className="num">
                      {j.total_clicks.toLocaleString("en-US")}
                    </td>
                    <td>{j.machine}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="actions">
          <button
            className="secondary"
            onClick={onDownload}
            disabled={downloading || !data || data.count === 0}
          >
            {downloading ? "Preparing..." : "Download Excel"}
          </button>
          <button onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}
