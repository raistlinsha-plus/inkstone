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
  return (
    <svg
      viewBox="0 0 48 48"
      className="motuan-sprite aji-sprite"
      data-companion-sprite="aji"
      data-state={mood}
      data-motion={animate ? "gentle" : "static"}
      shapeRendering="crispEdges"
      aria-hidden="true"
    >
      <path fill="#547b7133" d="M11 39h29v2H11zM15 42h18v1H15z" />
      <g
        transform={
          mood === "held" ? "translate(5 5) scale(1 1.15)" : "translate(5 9)"
        }
      >
        {ajiPaths.map(({ d, fill }) => (
          <path key={fill} d={d} fill={fill} />
        ))}
        {(mood === "resting" || wet) && (
          <>
            <path fill="#70c7aa" d="M6 10h5v4H6zM15 10h6v4h-6z" />
            <path fill="#19373b" d="M7 12h3v1H7zM16 12h4v1h-4z" />
          </>
        )}
        {mood === "landing" && <path fill="#318b81" d="M32 15h8v6h-2v-4h-6z" />}
        {outfit >= 1 && (
          <path fill="#e8ae5c" d="M10 19h8v1h-8zM13 20h3v2h-3z" />
        )}
        {outfit >= 2 && <path fill="#fff5d1" d="M29 4h3V2h4v2h3v2H29z" />}
      </g>
      {wet && (
        <g className="aji-bead">
          <path fill="#318b81" d="M7 5h1v2h1v1h1v3H5V8h1V7h1z" />
          <path fill="#c0ecd7" d="M6 8h1v2H6z" />
        </g>
      )}
      <path fill="#ae7249" d="M6 33h6v9l-3-2-3 2z" />
      <path fill="#f4d285" d="M7 34h4v5H7z" />
    </svg>
  );
}
