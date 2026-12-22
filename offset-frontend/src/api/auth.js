import axios from "axios";
import { currentSlug } from "../Config/Departments";

export const api = axios.create({
  baseURL: "http://127.0.0.1:8000/api",
});

// Attach the token to every request
api.interceptors.request.use((config) => {
  const token = localStorage.getItem("token");
  if (token) config.headers.Authorization = `Bearer ${token}`;
  // Tells the server whose data to use: "/pfl" -> "PFL"
  config.headers["X-Department"] = currentSlug().toUpperCase();
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err.response?.status === 401 && !err.config.url.includes("/token/")) {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      window.location.href = "/login";
    }
    return Promise.reject(err);
  },
);

export async function loginRequest(username, password, department) {
  try {
    const { data } = await api.post("/token/", {
      username,
      password,
      department,
    });

    return {
      token: data.access,
      refresh: data.refresh,
      user: data.user,
    };
  } catch (err) {
    if (err.response?.status === 401) {
      throw new Error(
        err.response.data?.detail ||
          "Invalid username, password, or department",
      );
    }

    throw new Error("Cannot reach the server");
  }
}
