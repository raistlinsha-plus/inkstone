import type { MotuanMood } from "./MotuanSprite";
import { ajiPaths } from "./aji";
import "./pond.css";
export default function AjiSprite({
  mood,
  outfit,
  animate,
}: {
  mood: MotuanMood;
  outfit: number;
  animate: boolean;
}) {
  const wet = mood === "happy" || mood === "milestone";
  const closed = wet || mood === "resting" || mood === "reading";
  return (
    <svg
      viewBox="0 0 48 48"
      className="motuan-sprite aji-sprite"
      data-companion-sprite="aji"
      data-state={mood}
      data-motion={animate ? "gentle" : "static"}
      aria-hidden="true"
    >
      <ellipse cx="24" cy="41" rx="18" ry="3" fill="#818b77" opacity=".14" />
      <path
        d="M5 41q10-2 18-1t18 0q-7 3-18 2T5 41Z"
        fill="#65795e"
        opacity=".24"
      />
      <g className="motuan-sprite-body" shapeRendering="crispEdges">
        <g transform="translate(6 10) scale(2)">
          {ajiPaths.map(({ d, fill }) => (
            <path key={fill} d={d} fill={fill} />
          ))}
        </g>
        {(closed || mood === "idle") && (
          <g className={closed ? undefined : "motuan-closed-eyes"}>
            <path fill="#5b9e86" d="M14 22h4v4h-4zM26 22h4v4h-4z" />
            <path fill="#233f3b" d="M13 23h6v2h-6zM25 23h6v2h-6z" />
          </g>
        )}
        {outfit >= 1 && (
          <path fill="#e9ba70" d="M17 33h12v2H17zM21 35h4v2h-4z" />
        )}
        {outfit >= 2 && <path fill="#f3e3be" d="M31 7h3V5h5v2h3v3H31z" />}
        {mood === "reading" && (
          <g>
            <path fill="#7e805c" d="M13 34h7v2h6v-2h7v7h-8v2h-4v-2h-8Z" />
            <path
              fill="#e7d8ad"
              d="M14 35h6v2h3v4h-3v-1h-6zm11 2h2v-2h5v5h-5v1h-2z"
            />
          </g>
        )}
        {(outfit > 0 || mood === "ready" || mood === "milestone") && (
          <g
            transform={
              mood === "ready" || mood === "milestone"
                ? "translate(31 25)"
                : "translate(6 28)"
            }
          >
            <path fill="#ae7249" d="M0 0h8v12H5v2H3v-2H0z" />
            <path fill="#f4d285" d="M1 1h6v10H5v1H3v-1H1z" />
            <path fill="#f3e3be" d="M1 5h2V3h2v2h2v2H1z" />
          </g>
        )}
      </g>
      {wet && (
        <path className="aji-bead" fill="#5b9e86" d="M6 6h2v3h2v4H4V9h2z" />
      )}
    </svg>
  );
}
