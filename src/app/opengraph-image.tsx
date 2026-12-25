import { ImageResponse } from "next/og";

export const alt =
  "LLM Tracker: compare frontier models from Claude, OpenAI, and Gemini";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          justifyContent: "space-between",
          width: "100%",
          height: "100%",
          padding: "64px 72px",
          background: "#111611",
          color: "#f2f3ea",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 18, fontSize: 32, color: "#f2f3ea" }}>
          <svg width="52" height="52" viewBox="0 0 32 32">
            <g fill="none" stroke="#a8ce87" strokeWidth="2.4" strokeLinecap="round"><path d="M16 29V13" /><path d="M16 27C16 20.5 12.4 18 7.6 17.4" /><path d="M16 27C16 20.5 19.6 18 24.4 17.4" /></g>
            <g fill="#a8ce87"><path d="M16 15.5C11.4 12 11.6 6.4 16 1.8c4.4 4.6 4.6 10.2 0 13.7Z" /><path d="M9.6 18.2C5 19 1.6 16 1.4 10.8 6.4 10.4 9.8 13.2 9.6 18.2Z" /><path d="M22.4 18.2c4.6.8 8-2.2 8.2-7.4-5-.4-8.4 2.4-8.2 7.4Z" /></g>
          </svg>
          LLM Tracker
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          <div style={{ fontSize: 76, lineHeight: 1.1, letterSpacing: -3 }}>
            Watch the frontier grow.
          </div>
          <div style={{ fontSize: 28, color: "#cbd2c4" }}>
            Releases, prices and test results, read from their own sources.
          </div>
        </div>
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            paddingTop: 24,
            borderTop: "1px solid #354030",
            fontSize: 23,
            color: "#a9b5a0",
          }}
        >
          <span>Claude · OpenAI · Gemini</span>
          <span>llm.raizhost.com</span>
        </div>
      </div>
    ),
    size,
  );
}
