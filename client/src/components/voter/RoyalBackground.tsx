import { Component, Suspense, lazy, useCallback, useEffect, useState, type ReactNode } from "react";
import "./royal-background.css";

const RoyalScene3D = lazy(() => import("./RoyalScene3D"));

function detectWebGL(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext("webgl2") || canvas.getContext("webgl")),
    );
  } catch {
    return false;
  }
}

class SceneErrorBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { hasError: boolean }
> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) return this.props.fallback;
    return this.props.children;
  }
}

function StaticRoyalFallback() {
  return (
    <div className="rb-fallback" aria-hidden="true">
      <div
        className="rb-fallback-orb"
        style={{ top: "4%", left: "6%", width: 260, height: 260 }}
      />
      <div
        className="rb-fallback-orb"
        style={{ bottom: "8%", right: "6%", width: 280, height: 280, opacity: 0.35 }}
      />

      {/* Static Golden Royal Crown Silhouette */}
      <svg
        className="rb-fallback-item rb-fallback-crown"
        viewBox="0 0 240 190"
        fill="none"
      >
        <defs>
          <linearGradient id="rb-gold-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#F0D99E" />
            <stop offset="48%" stopColor="#C8A252" />
            <stop offset="100%" stopColor="#9A7633" />
          </linearGradient>
        </defs>
        <path
          d="M36 142L24 72L78 106L120 44L162 106L216 72L204 142C168 158 72 158 36 142Z"
          fill="url(#rb-gold-grad)"
          fillOpacity="0.28"
          stroke="url(#rb-gold-grad)"
          strokeWidth="2.5"
        />
        <ellipse
          cx="120"
          cy="146"
          rx="84"
          ry="16"
          fill="url(#rb-gold-grad)"
          fillOpacity="0.24"
          stroke="url(#rb-gold-grad)"
          strokeWidth="2"
        />
        <circle cx="24" cy="68" r="6" fill="#E8CA82" />
        <circle cx="120" cy="36" r="8" fill="#E8CA82" />
        <circle cx="216" cy="68" r="6" fill="#E8CA82" />
        <path d="M120 14V32M112 22H128" stroke="#C8A252" strokeWidth="2.5" strokeLinecap="round" />
      </svg>

      {/* Static Filigree Halo Ring */}
      <svg
        className="rb-fallback-item rb-fallback-ring"
        viewBox="0 0 180 180"
        fill="none"
      >
        <circle cx="90" cy="90" r="72" stroke="#C8A252" strokeWidth="1.4" strokeDasharray="6 6" />
        <circle cx="90" cy="90" r="56" stroke="#B08D4B" strokeWidth="1" />
        <circle cx="90" cy="18" r="4" fill="#D8B66C" />
        <circle cx="90" cy="162" r="4" fill="#D8B66C" />
        <circle cx="18" cy="90" r="4" fill="#D8B66C" />
        <circle cx="162" cy="90" r="4" fill="#D8B66C" />
      </svg>

      {/* Static Queen Silhouette */}
      <svg
        className="rb-fallback-item rb-fallback-queen"
        viewBox="0 0 120 220"
        fill="none"
      >
        <defs>
          <linearGradient id="rb-bronze-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#D7B57E" />
            <stop offset="55%" stopColor="#A9824F" />
            <stop offset="100%" stopColor="#7C5E35" />
          </linearGradient>
        </defs>
        <path
          d="M22 200H98L90 176C72 152 68 122 72 92H48C52 122 48 152 30 176L22 200Z"
          fill="url(#rb-bronze-grad)"
          fillOpacity="0.28"
          stroke="url(#rb-bronze-grad)"
          strokeWidth="2"
        />
        <path d="M40 92L32 56L52 72L60 44L68 72L88 56L80 92H40Z" fill="url(#rb-bronze-grad)" fillOpacity="0.32" stroke="url(#rb-bronze-grad)" strokeWidth="1.8" />
        <circle cx="60" cy="36" r="5" fill="#D8B66C" />
      </svg>

      {/* Static King Silhouette */}
      <svg
        className="rb-fallback-item rb-fallback-king"
        viewBox="0 0 130 240"
        fill="none"
      >
        <defs>
          <linearGradient id="rb-silver-grad" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#E4E8F0" />
            <stop offset="52%" stopColor="#B8C0CE" />
            <stop offset="100%" stopColor="#8892A4" />
          </linearGradient>
        </defs>
        <path
          d="M22 220H108L98 192C78 164 74 130 78 96H52C56 130 52 164 32 192L22 220Z"
          fill="url(#rb-silver-grad)"
          fillOpacity="0.34"
          stroke="url(#rb-silver-grad)"
          strokeWidth="2"
        />
        <path d="M44 96C40 72 48 56 65 56C82 56 90 72 86 96H44Z" fill="url(#rb-silver-grad)" fillOpacity="0.36" stroke="url(#rb-silver-grad)" strokeWidth="2" />
        <path d="M65 20V50M52 33H78" stroke="#C8A252" strokeWidth="3.5" strokeLinecap="round" />
      </svg>
    </div>
  );
}

interface RoyalBackgroundProps {
  children: ReactNode;
}

export function RoyalBackground({ children }: RoyalBackgroundProps) {
  const [webglReady, setWebglReady] = useState<boolean | null>(null);
  const [contextLost, setContextLost] = useState(false);

  const handleContextLost = useCallback(() => {
    setContextLost(true);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setWebglReady(detectWebGL());
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  const show3D = webglReady === true && !contextLost;

  return (
    <div className="rb-root">
      {/* Layer 1: Warm ivory / cream luxury studio canvas */}
      <div className="rb-base" aria-hidden="true" />

      {/* Layer 2: Lazy-loaded Three.js floating royal objects (or static fallback) */}
      {show3D ? (
        <SceneErrorBoundary fallback={<StaticRoyalFallback />}>
          <Suspense fallback={<StaticRoyalFallback />}>
            <RoyalScene3D onContextLost={handleContextLost} />
          </Suspense>
        </SceneErrorBoundary>
      ) : webglReady === false || contextLost ? (
        <StaticRoyalFallback />
      ) : null}

      {/* Layer 3: Subtle studio lighting sheen & calm center readability veil */}
      <div className="rb-veil" aria-hidden="true" />
      <div className="rb-sheen" aria-hidden="true" />
      <div className="rb-ornament-frame" aria-hidden="true" />

      {/* Layer 4: Existing voting interface & cards */}
      <div className="rb-content">{children}</div>
    </div>
  );
}
