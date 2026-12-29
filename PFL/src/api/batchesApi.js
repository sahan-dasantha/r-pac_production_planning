const BASE_URL = "http://127.0.0.1:5001/api/batches"

async function request(path = "", options) {
  let response
  try {
    response = await fetch(`${BASE_URL}${path}`, options)
  } catch {
    throw new Error("The planner helper is not running. Start it with: py planner_api.py")
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) throw new Error(data?.error || "Something went wrong.")
  return data
}

export const listBatches = async () => (await request()).batches
export const getBatch = (id) => request(`/${id}`)
export const deleteBatch = (id) => request(`/${id}`, { method: "DELETE" })

export function uploadBatch(file) {
  const body = new FormData()
  body.append("file", file)
  return request("", { method: "POST", body })
}

export function previewBatch(file) {
  const body = new FormData()
  body.append("file", file)
  return request("/preview", { method: "POST", body })
}

export function addTicket(id, cells) {
  return request(`/${id}/rows`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cells }),
  })
}
export function saveSelected(filename, columns, rows) {
  return request("/selected", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ filename, columns, rows }),
  })
}