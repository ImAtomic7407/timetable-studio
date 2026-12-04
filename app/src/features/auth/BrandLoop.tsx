import { useEffect, useRef } from "react";
import crest from "../../assets/crest.svg";
import { LOOP_MS, ROUND_MS, letterFrames, orbFrames, PARTS, showFrames, type Geometry } from "./brandTimeline";

const LETTERS = ["F", "ı", "W", "p", "y"];
/** With "reduce motion": the three marks only take turns, each fading in its own place. */
const STILL_TURNS = [[0, 3300], [3600, 6900], [7200, 10500]] as const;

/**
 * The sign-in page's brand panel: Demo University, Rivertown, Timetable Studio
 * and FiWpy take turns in the same place, joined by one travelling shape
 * (rules and timing in `brandTimeline.ts`). Pictures only: the names are read out
 * once from the hidden line.
 */
export function BrandLoop() {
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stage = stageRef.current;
    if (!stage || !stage.animate) return;
    const $ = (sel: string) => stage.querySelector<HTMLElement>(sel)!;
    const still = matchMedia("(prefers-reduced-motion: reduce)");
    let anims: Animation[] = [];
    let live = true;
    let frame = 0;

    const run = () => {
      const t = anims[0]?.currentTime ?? 0;
      anims.forEach((a) => a.cancel());
      anims = [];
      const opts: KeyframeAnimationOptions = { duration: LOOP_MS, iterations: Infinity, fill: "both" };
      const play = (el: Element, frames: Keyframe[]) => anims.push(el.animate(frames, opts));
      stage.toggleAttribute("data-still", still.matches);
      if (still.matches) {
        [".si-uni", ".si-tts", ".si-fw"].forEach((sel, n) => {
          const [a, b] = STILL_TURNS[n];
          play($(sel), [
            ...(a ? [{ offset: 0, opacity: 0 }] : []),
            { offset: a / ROUND_MS, opacity: 0 }, { offset: (a + 300) / ROUND_MS, opacity: 1 },
            { offset: b / ROUND_MS, opacity: 1 }, { offset: Math.min((b + 300) / ROUND_MS, 1), opacity: 0 },
            ...(b + 300 < ROUND_MS ? [{ offset: 1, opacity: 0 }] : []),
          ]);
        });
      } else {
        const box = stage.getBoundingClientRect();
        const mid = (el: Element) => {
          const r = el.getBoundingClientRect();
          return { x: r.left - box.left + r.width / 2, y: r.top - box.top + r.height / 2 };
        };
        const em = parseFloat(getComputedStyle($(".si-fw-word")).fontSize);
        const letters = [...stage.querySelectorAll(".si-fl")];
        const g: Geometry = {
          mark: mid($(".si-uni .si-slot")),
          disc: $(".si-orb").offsetWidth,
          seal: $(".si-tts .si-slot").offsetWidth * 0.66,
          dot: $(".si-fw-dot").offsetWidth,
          rest: mid($(".si-fw-dot")),
          fx: mid(letters[0]).x,
          wx: mid(letters[2]).x,
          em,
        };
        const unit = parseFloat(getComputedStyle(stage).fontSize);
        const show = (sel: string, p: readonly [number, number, number, number]) => play($(sel), showFrames(p[0], p[1], p[2] * unit, p[3]));
        play($(".si-orb"), orbFrames(g));
        letters.forEach((l, i) => play(l, letterFrames(g, i)));
        show(".si-uni img", PARTS.crest);
        show(".si-uni .si-name", PARTS.crestName);
        show(".si-tts .si-seal-t", PARTS.sealLetter);
        show(".si-tts .si-name", PARTS.sealName);
      }
      anims.forEach((a) => { a.currentTime = t; });
      stage.setAttribute("data-on", "");
    };

    // Measure once the letters and the crest are in, so nothing lands off its mark.
    const fonts = document.fonts
      ? Promise.all([document.fonts.load('800 100px "FiWpy Mark"', "FiWpyı"), document.fonts.load('600 40px "Fraunces"', "XUT")])
      : Promise.resolve();
    const img = stage.querySelector("img")!;
    Promise.race([Promise.all([fonts, img.decode().catch(() => {})]), new Promise((r) => setTimeout(r, 900))])
      .catch(() => {})
      .then(() => { if (live) run(); });

    const again = () => {
      if (!live || !stage.hasAttribute("data-on")) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(run);
    };
    const watch = new ResizeObserver(again);
    watch.observe(stage);
    still.addEventListener("change", again);
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      watch.disconnect();
      still.removeEventListener("change", again);
      anims.forEach((a) => a.cancel());
    };
  }, []);

  return (
    <div className="si-brand">
      <span className="sr-only">Demo University, Rivertown · Timetable Studio · FiWpy</span>
      <div className="si-stage" ref={stageRef} aria-hidden="true">
        <div className="si-orb" />
        <div className="si-mark si-uni">
          <span className="si-slot"><img src={crest} alt="" width={238} height={256} draggable={false} /></span>
          <span className="si-name"><span className="si-line">Demo University,</span> <span className="si-line">Rivertown</span></span>
        </div>
        <div className="si-mark si-tts">
          <span className="si-slot"><span className="si-seal-t">T</span></span>
          <span className="si-name">Timetable Studio</span>
        </div>
        <div className="si-fw">
          <div className="si-fw-word">
            {LETTERS.map((l, i) => (
              <span key={l} className="si-fl">{l}{i === 1 && <span className="si-fw-dot" />}</span>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
