import {
  createGradientShimmerRenderer,
  getRandomWavePhase,
  IDLE_WAVE,
  isIntroComplete,
} from "../vendor/prism/gradient-shimmer.ts";

// Prism holds a plain surface for 700 ms (INTRO.delay) before the reveal, which suits a page
// loading in. After a click in Customize it reads as lag, so the reveal starts at once.
const PRISM_INTRO_DELAY_MS = 700;

export function startShimmer(onContextLost, { intro = false } = {}) {
  const canvas = document.createElement("canvas");
  canvas.id = "shimmer";
  canvas.setAttribute("aria-hidden", "true");
  const gl = canvas.getContext("webgl2", {
    alpha: true,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });

  if (!gl) {
    return;
  }

  const loseContext = gl.getExtension("WEBGL_lose_context");
  document.body.prepend(canvas);
  const renderer = createGradientShimmerRenderer(canvas);

  if (!renderer) {
    canvas.remove();
    loseContext?.loseContext();

    return;
  }

  let lastTime = performance.now();
  let wavePhase = getRandomWavePhase();
  let secondaryWavePhase = -wavePhase * 0.7;
  let introAnimation = intro ? { startedAt: lastTime - PRISM_INTRO_DELAY_MS } : null;
  let frame = 0;

  function draw(time = performance.now()) {
    const delta = Math.min((time - lastTime) / 1000, 0.064);
    lastTime = time;
    wavePhase += IDLE_WAVE.speed * delta;
    secondaryWavePhase += IDLE_WAVE.secondarySpeed * delta;

    renderer.render({
      time,
      wavePhase,
      secondaryWavePhase,
      introStartedAt: introAnimation?.startedAt ?? null,
      shineProgress: 0,
    });

    if (isIntroComplete(time, introAnimation, renderer.getStripeCount())) {
      introAnimation = null;
    }
  }

  function tick(time) {
    draw(time);
    frame = requestAnimationFrame(tick);
  }

  function resize() {
    renderer.resize();
    draw();
  }

  function stop() {
    cancelAnimationFrame(frame);
    window.removeEventListener("resize", resize);
    canvas.removeEventListener("webglcontextlost", lost);
    renderer.dispose();
    canvas.remove();

    if (!gl.isContextLost()) {
      loseContext?.loseContext();
    }
  }

  function lost() {
    stop();
    onContextLost();
  }

  try {
    resize();
  } catch {
    stop();

    return;
  }

  canvas.dataset.ready = "";

  if (introAnimation) {
    canvas.style.opacity = "0";
    canvas.style.transition = "opacity 0.3s";
    frame = requestAnimationFrame((time) => {
      canvas.style.opacity = "1";
      draw(time);
      frame = requestAnimationFrame(tick);
    });
  } else {
    frame = requestAnimationFrame(tick);
  }

  window.addEventListener("resize", resize);
  canvas.addEventListener("webglcontextlost", lost);

  return { stop, updateColor: renderer.readColors };
}
