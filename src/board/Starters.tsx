import { translate as t } from "../i18n";
import type { StarterKind } from "./drawing";
import { X } from "lucide-react";
export function Starters({
  close,
  insert,
}: {
  close: () => void;
  insert: (kind: StarterKind) => void;
}) {
  return (
    <section
      className="wb-starters"
      aria-label={t("白板模板", "Board templates")}
    >
      <header>
        <strong>{t("从模板开始", "Start from a template")}</strong>
        <button
          type="button"
          onClick={close}
          aria-label={t("收起模板", "Hide templates")}
        >
          <X size={15} />
        </button>
      </header>
      <div>
        {(["flow", "cluster", "ideas"] as const).map((type, i) => (
          <button key={type} onClick={() => insert(type)}>
            <svg
              width="124"
              height="68"
              viewBox="0 0 124 68"
              fill="none"
              aria-hidden
            >
              {type === "flow" ? (
                <>
                  <path
                    d="M14 26H109 M65 26V51H39V27"
                    stroke="#83928c"
                    strokeWidth="1.5"
                  />
                  <rect
                    x="4"
                    y="20"
                    width="21"
                    height="12"
                    rx="6"
                    fill="#a6d4bb"
                  />
                  <rect
                    x="30"
                    y="19"
                    width="20"
                    height="14"
                    rx="2"
                    fill="#afcde7"
                  />
                  <path d="M66 13L80 26 66 39 52 26Z" fill="#f0c978" />
                  <rect
                    x="90"
                    y="20"
                    width="29"
                    height="12"
                    rx="6"
                    fill="#a6d4bb"
                  />
                  <rect
                    x="56"
                    y="45"
                    width="21"
                    height="13"
                    rx="2"
                    fill="#edaeab"
                  />
                </>
              ) : type === "cluster" ? (
                <>
                  <path
                    d="M21 16C48 16 32 34 62 34S76 16 103 16M21 52C48 52 32 34 62 34S76 52 103 52"
                    stroke="#82968c"
                    strokeWidth="1.6"
                  />
                  <rect
                    x="45"
                    y="26"
                    width="34"
                    height="16"
                    rx="8"
                    fill="#71ad91"
                  />
                  {["#f0c978", "#afcde7", "#edaeab", "#afcde7"].map((c, k) => (
                    <rect
                      key={k}
                      x={k < 2 ? 5 : 91}
                      y={k % 2 ? 47 : 9}
                      width={27}
                      height="12"
                      rx="3"
                      fill={c}
                    />
                  ))}
                </>
              ) : (
                <>
                  {["#f2cf7f", "#accce7", "#a6d4bb"].map((c, k) => (
                    <g
                      key={k}
                      transform={"translate(" + (10 + 36 * k) + " 12)"}
                    >
                      <rect
                        width="30"
                        height="44"
                        rx="3"
                        stroke="#94a89f"
                        opacity=".58"
                      />
                      <path
                        d="M5 7h12"
                        stroke="#819289"
                        strokeWidth="2"
                        strokeLinecap="round"
                      />
                      <rect
                        x="4"
                        y="13"
                        width="22"
                        height="19"
                        rx="2"
                        fill={c}
                      />
                    </g>
                  ))}
                </>
              )}
            </svg>
            {
              [
                t("流程图", "Flowchart"),
                t("思维导图", "Mind map"),
                t("头脑风暴", "Brainstorm"),
              ][i]
            }
          </button>
        ))}
      </div>
      <p>
        {t(
          "双击空白处写便签，也可以从左侧拖入资料",
          "Double-click for a note or drag in a document",
        )}
      </p>
    </section>
  );
}
