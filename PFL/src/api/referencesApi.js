// src/api/referencesApi.js
// Talks to the PFL helper (planner_api.py) about references and machines.

const BASE_URL = import.meta.env.VITE_API_URL ?? "http://127.0.0.1:5001";

async function request(path, options) {
  let response;
  try {
    response = await fetch(`${BASE_URL}${path}`, options);
  } catch {
    throw new Error(
      "The planner helper is not running. Start it with: py planner_api.py",
    );
  }

  let data = null;
  try {
    data = await response.json();
  } catch {
    // the answer has no text
  }
  if (!response.ok) throw new Error(data?.error || "Something went wrong.");
  return data;
}

const JSON_HEADERS = { "Content-Type": "application/json" };

// All references: [ { reference, brand, front_colours, back_colours, length_mm,
//                     pieces_across, cutting_machine, updated_at } ]
export async function listReferences() {
  const data = await request("/api/references");
  return data?.references ?? [];
}

// The printing machines (R1 to R7 with their colour limits) and the cutting machines (C1 to C6)
export async function getMachines() {
  const data = await request("/api/machines");
  return {
    machines: data?.machines ?? [],
    cutTypes: data?.cut_types ?? [],
  };
}

// Adds a reference, or changes it if it already exists.
// item = { reference, brand, front_colours, back_colours, length_mm, pieces_across, cutting_machine }
export function saveReference(item) {
  return request("/api/references", {
    method: "POST",
    headers: JSON_HEADERS,
    body: JSON.stringify(item),
  });
}

export function deleteReference(reference) {
  return request("/api/references", {
    method: "DELETE",
    headers: JSON_HEADERS,
    body: JSON.stringify({ reference }),
  });
}
