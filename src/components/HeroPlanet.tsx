import * as React from "react"
import AsteroidBeltPlanet, {
  type BeltPlanetParams,
  type RenderBackend,
  type StippleMode,
} from "@/components/ui/asteroid-belt-planet"

const BASE_HERO_PARAMS: Partial<BeltPlanetParams> = {
  ink: "#f2f0ea",
  background: "#050505",
  craters: 1.08,
  relief: 1.12,
  maria: 0.62,
  spin: 1,
  lightAngle: 142,
  lightFront: 0.24,
  beltInner: 1.22,
  beltOuter: 2.48,
  thickness: 0.13,
  tilt: 23,
  roll: 29,
  rocks: 5400,
  rockSize: 1,
  dust: 1.05,
  haze: 1,
  beltShadow: 0.88,
  speed: 1,
  stippleSize: 1,
  levels: 4,
  stars: 1.15,
  grain: 1,
  exposure: 1.02,
  seed: 7,
}

const STIPPLE_MODES: { value: StippleMode; label: string }[] = [
  { value: "dither", label: "Dither" },
  { value: "halftone", label: "Halftone" },
  { value: "none", label: "Smooth" },
]

export default function HeroPlanet() {
  const [viewport, setViewport] = React.useState<"desktop" | "tablet" | "mobile">("desktop")
  const [stipple, setStipple] = React.useState<StippleMode>("dither")
  const [interacted, setInteracted] = React.useState(false)
  const [backend, setBackend] = React.useState<RenderBackend | null>(null)

  React.useEffect(() => {
    const mobileMq = window.matchMedia("(max-width: 760px)")
    const tabletMq = window.matchMedia("(max-width: 1100px)")
    const syncViewport = () => {
      if (mobileMq.matches) setViewport("mobile")
      else if (tabletMq.matches) setViewport("tablet")
      else setViewport("desktop")
    }
    syncViewport()
    mobileMq.addEventListener("change", syncViewport)
    tabletMq.addEventListener("change", syncViewport)

    return () => {
      mobileMq.removeEventListener("change", syncViewport)
      tabletMq.removeEventListener("change", syncViewport)
    }
  }, [])

  const params = React.useMemo<Partial<BeltPlanetParams>>(() => {
    const framing: Partial<BeltPlanetParams> =
      viewport === "mobile"
        ? { center: [0.5, 0.69], size: 0.86 }
        : viewport === "tablet"
          ? { center: [0.72, 0.66], size: 0.74 }
          : { center: [0.72, 0.52], size: 0.96 }

    return {
      ...BASE_HERO_PARAMS,
      ...framing,
      stipple,
      stippleSize: stipple === "halftone" ? 1.8 : 1,
    }
  }, [viewport, stipple])

  return (
    <AsteroidBeltPlanet
      className="hero-planet-section"
      height="max(680px, min(100svh, 920px))"
      params={params}
      preferWebGPU
      onBackendChange={setBackend}
      interactive
      shatter
      reform={9000}
      aria-label="Interactive cratered planet with an orbiting asteroid belt"
    >
      <div className="hero-grid-overlay" aria-hidden="true" />
      <div className="hero-scrim" aria-hidden="true" />
      <div
        className="hero-overlay section-grid"
        onPointerDown={() => {
          if (!interacted) setInteracted(true)
        }}
      >
        <b className="cross cross-one" aria-hidden="true">+</b>

        <div className="hero-copy reveal-hero">
          <p className="index">
            <span className="index-num">01</span>
            <i />
            <span>INTRODUCTION</span>
          </p>
          <h1 className="hero-title" data-shatter>
            Building across
            <br />
            web, AI &amp; <em>systems.</em>
          </h1>
          <p className="lede">
            Hi, I’m Adarsh Kumar Padhan — a developer building web applications, AI-powered tools, and core systems with clarity and purpose.
          </p>
          <div className="hero-actions">
            <a className="cta-primary" href="#github">
              Explore projects <span aria-hidden="true">↘</span>
            </a>
            <a className="text-link" href="/about">
              About me →
            </a>
          </div>
        </div>

        <div className="hero-bottom">
          <div className="hero-foot">
            <span>01</span>
            <i />
            <span>IDEAS / CODE / IMPACT</span>
            {backend && backend !== "fallback" ? (
              <span className="backend-badge" title={`Rendering with ${backend.toUpperCase()}`}>
                {backend.toUpperCase()}
              </span>
            ) : null}
          </div>

          <div className="hero-controls">
            <span className={interacted ? "hero-hint hidden" : "hero-hint"}>
              Drag belt · Throw rocks at title
            </span>
            <div className="stipple-toggle" role="group" aria-label="Render print mode">
              {STIPPLE_MODES.map((mode) => (
                <button
                  key={mode.value}
                  type="button"
                  aria-pressed={stipple === mode.value}
                  onClick={(e) => {
                    e.stopPropagation()
                    setStipple(mode.value)
                    setInteracted(true)
                  }}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </AsteroidBeltPlanet>
  )
}
