"use client";

import React from "react";

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * Next.js global error boundary — catches errors in root layout.tsx.
 * Must render its own <html> and <body> tags.
 */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  return (
    <html lang="en">
      <head>
        <style>{`
          *, *::before, *::after { box-sizing: border-box; }
          :root { color-scheme: light dark; }
          body { margin: 0; background: #f8fafc; color: #0f172a; font-family: system-ui, sans-serif; }
          .ge-desc { color: #64748b; overflow-wrap: anywhere; }
          .ge-id { color: #94a3b8; overflow-wrap: anywhere; }
          .ge-btn { background: #0f172a; color: #ffffff; }
          @media (prefers-color-scheme: dark) {
            body { background: #020617; color: #f8fafc; }
            .ge-desc { color: #94a3b8; }
            .ge-id { color: #64748b; }
            .ge-btn { background: #4f46e5; color: #ffffff; }
          }
        `}</style>
      </head>
      <body>
        <div
          style={{
            minHeight: "100vh",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: "1rem",
          }}
        >
          <div style={{ maxWidth: 400, width: "100%", textAlign: "center" }}>
            <h1 style={{ fontSize: "1.25rem", fontWeight: 700, marginBottom: 8 }}>
              Critical Application Error
            </h1>
            <p className="ge-desc" style={{ fontSize: "0.875rem", marginBottom: 20 }}>
              {error.message || "The application encountered a fatal error."}
            </p>
            {error.digest && (
              <p className="ge-id" style={{ fontSize: "0.75rem", marginBottom: 20, fontFamily: "monospace" }}>
                Error ID: {error.digest}
              </p>
            )}
            <button
              className="ge-btn"
              onClick={reset}
              style={{
                padding: "0.5rem 1.25rem",
                border: "none",
                borderRadius: "0.5rem",
                fontSize: "0.875rem",
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              Reload Application
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
