// The Files tab's calls to the Django API.
//
// The same axios instance that api/jobs.js uses (adds the login token and base URL).
import { api } from "./auth";

// [{ date: "2026-12-08", count: 12 }, ...] newest day first
export async function listDays() {
  const { data } = await api.get("/files/");
  return data;
}

// { date, count, jobs: [...] } the jobs planned on that day
export async function getDayJobs(date) {
  const { data } = await api.get(`/files/${date}/`);
  return data;
}

// The Excel file of that day, as { blob, filename }
export async function downloadDayExcel(date) {
  const res = await api.get(`/files/${date}/download/`, {
    responseType: "blob", // the file, not JSON
  });
  return { blob: res.data, filename: `job-plans-${date}.xlsx` };
}

// GET /api/jobs/schedule/?batch=ID -> the monthly planning schedule (Excel file):
// the Job plans cut into months by the order place date. All batches without an id.
// Returns { blob, filename }; the server chooses the file name.
export async function downloadScheduleExcel(batchId) {
  const res = await api.get("/jobs/schedule/", {
    params: batchId ? { batch: batchId } : {},
    responseType: "blob", // the file, not JSON
  });
  const match = /filename="?([^";]+)"?/.exec(
    res.headers["content-disposition"] || "",
  );
  return {
    blob: res.data,
    filename: match ? match[1] : "planning-schedule.xlsx",
  };
}

// GET /api/jobs/export/?month=2026-08 -> the Excel file of ONE order place month
// ("none" = the jobs that have no order place date). Returns { blob, filename }.
export async function downloadMonthExcel(month) {
  const res = await api.get("/jobs/export/", {
    params: { month },
    responseType: "blob", // the file, not JSON
  });
  const match = /filename="?([^";]+)"?/.exec(
    res.headers["content-disposition"] || "",
  );
  return {
    blob: res.data,
    filename: match ? match[1] : `job-plans-${month}.xlsx`,
  };
}
