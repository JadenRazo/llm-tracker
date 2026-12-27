import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { SHARE_ALT, SHARE_SIZE } from "@/lib/sharing";

export const alt = SHARE_ALT;
export const size = SHARE_SIZE;
export const contentType = "image/png";

/** The three lines of the home page, drawn by hand after their shape in December 2026. No scale, names or numbers: those would go out of date. */
const LINES = [
  { color: "#8ab4f8", path: "M520 548H604V494H664V440H752V392H806V330H900V286H962V226H1034V146H1136" },
  { color: "#f5f5f5", path: "M430 498H540V442H616V404H724V346H782V310H872V238H944V204H1008V124H1070V100H1136" },
  { color: "#e99a7c", path: "M470 520H574V466H640V420H700V368H838V270H920V216H988V168H1052V112H1100V100H1136" },
];
const ENDS = [[1136, 146, "#8ab4f8"], [1116, 100, "#f5f5f5"], [1136, 100, "#e99a7c"]] as const;

const font = (file: string) => readFile(join(process.cwd(), "src/assets/fonts", file));

export default async function OpenGraphImage() {
  const [playfair, inter] = await Promise.all([font("PlayfairDisplay-SemiBold.ttf"), font("Inter-Medium.ttf")]);
  return new ImageResponse(
    (
      <div style={{ display: "flex", position: "relative", width: "100%", height: "100%", background: "#111611", color: "#f2f3ea", fontFamily: "Inter" }}>
        <svg width="1200" height="630" viewBox="0 0 1200 630" style={{ position: "absolute", top: 0, left: 0 }}>
          <g stroke="#263023" strokeWidth="1">{[182, 296, 410, 524].map((y) => <path key={y} d={`M640 ${y}H1136`} />)}</g>
          {LINES.map(({ color, path }) => <path key={color} d={path} fill="none" stroke={color} strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />)}
          {ENDS.map(([x, y, color]) => <circle key={color} cx={x} cy={y} r="10" fill="#111611" stroke={color} strokeWidth="5" />)}
        </svg>
        <div style={{ display: "flex", flexDirection: "column", justifyContent: "space-between", width: "100%", height: "100%", padding: "60px 64px 54px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, fontFamily: "Playfair Display", fontSize: 34 }}>
            <svg width="50" height="50" viewBox="0 0 32 32">
              <g fill="none" stroke="#a8ce87" strokeWidth="2.4" strokeLinecap="round"><path d="M16 29V13" /><path d="M16 27C16 20.5 12.4 18 7.6 17.4" /><path d="M16 27C16 20.5 19.6 18 24.4 17.4" /></g>
              <g fill="#a8ce87"><path d="M16 15.5C11.4 12 11.6 6.4 16 1.8c4.4 4.6 4.6 10.2 0 13.7Z" /><path d="M9.6 18.2C5 19 1.6 16 1.4 10.8 6.4 10.4 9.8 13.2 9.6 18.2Z" /><path d="M22.4 18.2c4.6.8 8-2.2 8.2-7.4-5-.4-8.4 2.4-8.2 7.4Z" /></g>
            </svg>
            LLM Tracker
          </div>
          <div style={{ display: "flex", flexDirection: "column", marginTop: -96 }}>
            <div style={{ display: "flex", flexDirection: "column", fontFamily: "Playfair Display", fontSize: 92, lineHeight: 1.06, letterSpacing: -1.5 }}>
              <span>Watch the</span>
              <span>frontier grow.</span>
            </div>
          </div>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 25, color: "#b9c4b1" }}>
            <span style={{ color: "#f2f3ea" }}>llm.raizhost.com</span>
            <span>by RaizHost</span>
          </div>
        </div>
      </div>
    ),
    {
      ...size,
      fonts: [
        { name: "Playfair Display", data: playfair, weight: 600, style: "normal" },
        { name: "Inter", data: inter, weight: 500, style: "normal" },
      ],
    },
  );
}
