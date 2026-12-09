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
