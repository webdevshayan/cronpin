"use client";

import { useEffect, useState } from "react";

export default function ThemeToggle() {
  const [theme, setTheme] = useState<"light" | "dark">("light");

  useEffect(() => {
    const current = document.documentElement.getAttribute("data-theme");
    if (current === "dark" || current === "light") setTheme(current);
  }, []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    try {
      localStorage.setItem("cronpin-theme", next);
    } catch {
      /* private mode — ignore */
    }
  }

  return (
    <button className="theme-toggle" onClick={toggle} aria-label="Toggle dark mode" suppressHydrationWarning>
      {theme === "dark" ? "Light" : "Dark"}
    </button>
  );
}
