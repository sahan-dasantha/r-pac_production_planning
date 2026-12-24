import { useEffect, useState } from "react"
import { applyTheme, currentTheme, STORAGE_KEY } from "../utils/theme"
import "./ThemeToggle.css"

// A round, smiling sun (shown in the dark theme: click it to go back to light)
function CuteSun() {
  return (
    <svg className="theme-icon" width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <g stroke="#f2b82e" strokeWidth="2.2" strokeLinecap="round">
        <path d="M16 3.2v2.6" />
        <path d="M16 26.2v2.6" />
        <path d="M3.2 16h2.6" />
        <path d="M26.2 16h2.6" />
        <path d="M6.95 6.95l1.85 1.85" />
        <path d="M23.2 23.2l1.85 1.85" />
        <path d="M6.95 25.05l1.85-1.85" />
        <path d="M23.2 8.8l1.85-1.85" />
      </g>
      <circle cx="16" cy="16" r="7.6" fill="#f8cf55" stroke="#e8a823" strokeWidth="1.2" />
      <circle cx="13.2" cy="14.9" r="1" fill="#6a4a0c" />
      <circle cx="18.8" cy="14.9" r="1" fill="#6a4a0c" />
      <circle cx="11.5" cy="17.9" r="1.45" fill="#f29b7a" opacity="0.75" />
      <circle cx="20.5" cy="17.9" r="1.45" fill="#f29b7a" opacity="0.75" />
      <path d="M13.5 18.3q2.5 2.3 5 0" fill="none" stroke="#6a4a0c" strokeWidth="1.2" strokeLinecap="round" />
    </svg>
  )
}

// A sleepy crescent moon with two little stars (shown in the light theme: click it to go dark)
function CuteMoon() {
  return (
    <svg className="theme-icon" width="30" height="30" viewBox="0 0 32 32" aria-hidden="true">
      <defs>
        <mask id="theme-moon-cut">
          <rect width="32" height="32" fill="#fff" />
          <circle cx="22" cy="11.5" r="8.5" fill="#000" />
        </mask>
      </defs>
      <circle cx="15" cy="17" r="10" fill="#f6e3a0" mask="url(#theme-moon-cut)" />
      <path d="M8.8 17.4q1.6 1.7 3.2 0" fill="none" stroke="#7a5a14" strokeWidth="1.2" strokeLinecap="round" />
      <circle cx="8.6" cy="20.6" r="1.4" fill="#f29b7a" opacity="0.75" />
      <path d="M10.7 21.3q1.2 1.2 2.4 0" fill="none" stroke="#7a5a14" strokeWidth="1.2" strokeLinecap="round" />
      <path d="M25.5 6.2l.85 2.15 2.15.85-2.15.85-.85 2.15-.85-2.15-2.15-.85 2.15-.85z" fill="#ffe9a0" />
      <path d="M27.4 16.2l.55 1.4 1.4.55-1.4.55-.55 1.4-.55-1.4-1.4-.55 1.4-.55z" fill="#ffe9a0" />
    </svg>
  )
}

// The button in the top right corner of the header.
// Light theme: a moon (click for dark). Dark theme: a sun (click for light).
function ThemeToggle() {
  const [theme, setTheme] = useState(currentTheme)

  // If the theme is changed in another tab of the browser, this tab follows
  useEffect(() => {
    function follow(event) {
      if (event.key === STORAGE_KEY && (event.newValue === "dark" || event.newValue === "light")) {
        applyTheme(event.newValue)
        setTheme(event.newValue)
      }
    }
    window.addEventListener("storage", follow)
    return () => window.removeEventListener("storage", follow)
  }, [])

  function toggle() {
    const next = theme === "dark" ? "light" : "dark"
    applyTheme(next)
    setTheme(next)
  }

  const label = theme === "dark" ? "Switch to the light theme" : "Switch to the dark theme"

  return (
    <button type="button" className="theme-toggle" onClick={toggle} aria-label={label} title={label}>
      {theme === "dark" ? <CuteSun key="sun" /> : <CuteMoon key="moon" />}
    </button>
  )
}

export default ThemeToggle