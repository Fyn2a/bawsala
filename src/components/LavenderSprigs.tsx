import type { RadarItem } from "@/lib/queries";
import { shortTitle } from "@/lib/search-params";

const LEANS = [6, -4, 3, -6, 5, -2, 4, -5, 3, -3];
const BASE_Y = 232;

const round = (value: number) => Number(value.toFixed(2));

/** The geometry of design/mockups/mockup-1-margin-notes.html, one pair of buds per score point. */
function Sprig({ score, index, status }: { score: number; index: number; status: string }) {
  const height = 84 + score * 20;
  const top = BASE_Y - height;
  const lean = LEANS[index % LEANS.length];
  const stemX = (y: number) => 29 + lean * ((BASE_Y - y) / height) ** 2 * 2;

  return (
    <svg className={status} viewBox="3 36 52 196" aria-hidden="true">
      <path className="stem" d={`M29 240 Q29 ${BASE_Y - height / 2} ${round(stemX(top))} ${top + 4}`} />
      <path className="stem" d="M29 222 q-3 -26 -15 -36 M29 208 q4 -18 13 -26" />
      {Array.from({ length: score }, (_, pair) => {
        const y = top + 16 + pair * 18;
        const radius = 5.4 + pair * 0.5;
        return [-1, 1].map((side) => {
          const x = round(stemX(y) + side * (radius + 1));
          return (
            <ellipse
              key={`${pair}:${side}`}
              className="bud"
              cx={x}
              cy={y}
              rx={round(radius - 0.8)}
              ry={round(radius + 2.6)}
              transform={`rotate(${side * 32} ${x} ${y})`}
            />
          );
        });
      })}
      <ellipse className="bud" cx={round(stemX(top))} cy={top} rx="4" ry="7.5" />
    </svg>
  );
}

/** One sprig per listed paper, in list order. Each links to its card (`#paper-<id>`). */
export function LavenderSprigs({ items }: { items: RadarItem[] }) {
  return (
    <div className="sprigs">
      {items.map(({ id, title, publicationStatus, analysis }, index) => {
        const name = shortTitle(title);
        const score = analysis.ksaRelevanceScore;
        return (
          <a
            key={id}
            href={`#paper-${id}`}
            title={`${name}, KSA relevance ${score}/5`}
            aria-label={`${name}, KSA relevance ${score} out of 5`}
          >
            <Sprig score={score} index={index} status={publicationStatus} />
          </a>
        );
      })}
    </div>
  );
}
