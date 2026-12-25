import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import {
  buildFacetedDiamond,
  buildKingPiece,
  buildQueenPiece,
  buildRoyalCrown,
  buildRoyalHaloRing,
  createRoyalMaterials,
  disposeObjectTree,
} from "./royal-models";

interface RoyalScene3DProps {
  onContextLost: () => void;
}

interface PlacedItem {
  obj: THREE.Object3D;
  baseX: number;
  baseY: number;
  baseZ: number;
  scale: number;
}

function createGoldenMotes(
  texture: THREE.CanvasTexture,
  count: number,
): { points: THREE.Points; seeds: Float32Array } {
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    // Distribute mainly along the left & right atmospheric wings so center stays calm
    const side = i % 2 === 0 ? -1 : 1;
    const x = side * (3.2 + Math.random() * 5.2);
    const y = (Math.random() - 0.5) * 9.5;
    const z = -1.5 - Math.random() * 6.5;
    positions[i * 3] = x;
    positions[i * 3 + 1] = y;
    positions[i * 3 + 2] = z;

    seeds[i * 3] = Math.random() * Math.PI * 2;
    seeds[i * 3 + 1] = 0.08 + Math.random() * 0.14;
    seeds[i * 3 + 2] = 0.18 + Math.random() * 0.28;
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));

  const material = new THREE.PointsMaterial({
    map: texture,
    size: 0.28,
    sizeAttenuation: true,
    transparent: true,
    opacity: 0.44,
    depthWrite: false,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geometry, material);
  return { points, seeds };
}

export default function RoyalScene3D({ onContextLost }: RoyalScene3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const width = Math.max(host.clientWidth, window.innerWidth, 1);
    const height = Math.max(host.clientHeight, window.innerHeight, 1);
    const isMobileInit = width < 768;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isMobileInit || width >= 480,
        alpha: true,
        powerPreference: "low-power",
      });
    } catch {
      onContextLost();
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, isMobileInit ? 1.5 : 2));
    renderer.setSize(width, height);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.setClearColor(0x000000, 0);
    host.appendChild(renderer.domElement);

    const handleLost = (e: Event) => {
      e.preventDefault();
      onContextLost();
    };
    renderer.domElement.addEventListener("webglcontextlost", handleLost);

    const scene = new THREE.Scene();

    // Physically-based studio environment reflections for authentic champagne gold sheen
    const pmrem = new THREE.PMREMGenerator(renderer);
    const roomEnv = new RoomEnvironment();
    const envTarget = pmrem.fromScene(roomEnv, 0.045);
    scene.environment = envTarget.texture;
    roomEnv.dispose();
    pmrem.dispose();

    const camera = new THREE.PerspectiveCamera(34, width / height, 0.1, 45);
    camera.position.set(0, 0.1, 12.2);

    // Balanced studio lighting rig (warm champagne key, cool pearl fill, warm bronze rim)
    const hemi = new THREE.HemisphereLight(0xfffcf5, 0xd8cbb2, 0.92);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff4dd, 2.15);
    keyLight.position.set(5.5, 6.8, 7.2);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xe6ecf7, 1.15);
    fillLight.position.set(-6.8, 2.2, 5.4);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xf3d49b, 1.65);
    rimLight.position.set(-3.5, 5.5, -5.8);
    scene.add(rimLight);

    const palette = createRoyalMaterials();
    const radialSegments = isMobileInit ? 36 : 56;
    const chessSegments = isMobileInit ? 32 : 48;

    // Hero & secondary 3D royal assemblies
    const crown = buildRoyalCrown(palette, radialSegments);
    crown.rotation.set(0.18, 0.35, -0.07);
    scene.add(crown);

    const king = buildKingPiece(palette, chessSegments);
    king.rotation.set(0.06, -0.45, -0.08);
    scene.add(king);

    const queen = buildQueenPiece(palette, chessSegments);
    queen.rotation.set(0.04, 0.55, 0.085);
    scene.add(queen);

    const haloRing = buildRoyalHaloRing(palette);
    haloRing.rotation.set(0.45, -0.5, 0.25);
    scene.add(haloRing);

    const distantCrown = buildRoyalCrown(palette, Math.max(24, Math.floor(radialSegments * 0.55)));
    distantCrown.rotation.set(0.24, -0.8, 0.1);
    scene.add(distantCrown);

    const diamondLeft = buildFacetedDiamond(palette, palette.champagneGold);
    const diamondRight = buildFacetedDiamond(palette, palette.softSilver);
    const diamondFar = buildFacetedDiamond(palette, palette.subtleBronze);
    scene.add(diamondLeft, diamondRight, diamondFar);

    const moteCount = isMobileInit ? 14 : 28;
    const motes = createGoldenMotes(palette.sparkleTexture, moteCount);
    const moteBasePositions = new Float32Array(
      (motes.points.geometry.getAttribute("position") as THREE.BufferAttribute).array,
    );
    scene.add(motes.points);

    // Responsive placement map keeping the center voting cards completely clean
    const placed: Record<string, PlacedItem> = {
      crown: { obj: crown, baseX: -5.2, baseY: 2.05, baseZ: -1.1, scale: 1.02 },
      queen: { obj: queen, baseX: -4.95, baseY: -1.95, baseZ: -0.9, scale: 0.94 },
      king: { obj: king, baseX: 5.15, baseY: -1.55, baseZ: -0.75, scale: 0.96 },
      halo: { obj: haloRing, baseX: 5.1, baseY: 2.05, baseZ: -2.6, scale: 1.08 },
      distantCrown: { obj: distantCrown, baseX: 5.35, baseY: 2.15, baseZ: -4.5, scale: 0.42 },
      diamondLeft: { obj: diamondLeft, baseX: -3.55, baseY: 0.45, baseZ: -4.2, scale: 0.72 },
      diamondRight: { obj: diamondRight, baseX: 3.75, baseY: 0.65, baseZ: -3.8, scale: 0.66 },
      diamondFar: { obj: diamondFar, baseX: 3.35, baseY: -2.9, baseZ: -5.2, scale: 0.54 },
    };

    const applyResponsiveLayout = (w: number, h: number) => {
      const aspect = w / Math.max(h, 1);
      const halfHeight = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * camera.position.z;
      const halfWidth = halfHeight * aspect;
      const mobile = w < 768;
      const tablet = w >= 768 && w < 1200;

      // Push objects cleanly into left/right peripheral corridors
      const wingX = mobile ? Math.max(1.55, halfWidth * 0.86) : Math.max(3.6, halfWidth * 0.73);
      const globalScale = mobile ? 0.58 : tablet ? 0.8 : Math.min(1.06, Math.max(0.86, w / 1440));

      placed.crown.baseX = -wingX * (mobile ? 0.98 : 1.02);
      placed.crown.baseY = mobile ? 2.85 : 1.85;
      placed.crown.baseZ = mobile ? -2.2 : -1.0;
      placed.crown.scale = 1.02 * globalScale;

      placed.queen.baseX = -wingX * (mobile ? 1.04 : 0.98);
      placed.queen.baseY = mobile ? -2.05 : -1.95;
      placed.queen.baseZ = mobile ? -1.8 : -0.85;
      placed.queen.scale = 0.92 * globalScale;

      placed.king.baseX = wingX * (mobile ? 1.02 : 0.99);
      placed.king.baseY = mobile ? -1.45 : -1.55;
      placed.king.baseZ = mobile ? -1.7 : -0.7;
      placed.king.scale = 0.95 * globalScale;

      placed.halo.baseX = wingX * (mobile ? 1.05 : 1.01);
      placed.halo.baseY = mobile ? 2.75 : 2.05;
      placed.halo.baseZ = -2.8;
      placed.halo.scale = 1.05 * globalScale;

      placed.distantCrown.baseX = wingX * (mobile ? 1.06 : 1.02);
      placed.distantCrown.baseY = mobile ? 2.75 : 2.1;
      placed.distantCrown.baseZ = -4.6;
      placed.distantCrown.scale = 0.44 * globalScale;

      placed.diamondLeft.baseX = -wingX * 0.72;
      placed.diamondLeft.baseY = 0.25;
      placed.diamondLeft.baseZ = -4.3;
      placed.diamondLeft.scale = 0.68 * globalScale;
      placed.diamondLeft.obj.visible = !mobile;

      placed.diamondRight.baseX = wingX * 0.74;
      placed.diamondRight.baseY = 0.72;
      placed.diamondRight.baseZ = -3.9;
      placed.diamondRight.scale = 0.62 * globalScale;
      placed.diamondRight.obj.visible = !mobile;

      placed.diamondFar.baseX = wingX * 0.66;
      placed.diamondFar.baseY = -2.85;
      placed.diamondFar.baseZ = -5.2;
      placed.diamondFar.scale = 0.52 * globalScale;
      placed.diamondFar.obj.visible = !mobile;

      for (const item of Object.values(placed)) {
        item.obj.scale.setScalar(item.scale);
      }
    };

    const renderFrameAt = (elapsed: number) => {
      // Main golden crown: continuous seamless 360° vertical rotation (~28s per turn)
      crown.rotation.y = 0.35 + elapsed * 0.22;
      crown.rotation.x = 0.18 + Math.sin(elapsed * 0.41) * 0.05;
      crown.rotation.z = -0.07 + Math.cos(elapsed * 0.33) * 0.035;
      crown.position.set(
        placed.crown.baseX + Math.sin(elapsed * 0.29) * 0.08,
        placed.crown.baseY + Math.sin(elapsed * 0.62) * 0.18,
        placed.crown.baseZ,
      );

      // King chess piece: independent graceful vertical float & subtle sway
      king.position.set(
        placed.king.baseX + Math.cos(elapsed * 0.27) * 0.07,
        placed.king.baseY + Math.sin(elapsed * 0.74 + 1.1) * 0.24,
        placed.king.baseZ,
      );
      king.rotation.y = -0.45 + Math.sin(elapsed * 0.23) * 0.35 + elapsed * 0.09;
      king.rotation.z = -0.08 + Math.sin(elapsed * 0.48) * 0.03;

      // Queen chess piece: complementary independent float & gentle spin
      queen.position.set(
        placed.queen.baseX + Math.sin(elapsed * 0.31 + 2.0) * 0.07,
        placed.queen.baseY + Math.sin(elapsed * 0.68 + 2.9) * 0.22,
        placed.queen.baseZ,
      );
      queen.rotation.y = 0.55 - elapsed * 0.11;
      queen.rotation.z = 0.085 + Math.cos(elapsed * 0.44) * 0.032;

      // Filigree halo ring & distant secondary crown
      haloRing.position.set(
        placed.halo.baseX,
        placed.halo.baseY + Math.sin(elapsed * 0.46 + 0.5) * 0.14,
        placed.halo.baseZ,
      );
      haloRing.rotation.x = 0.42 + Math.sin(elapsed * 0.21) * 0.18;
      haloRing.rotation.y = -0.5 + elapsed * 0.13;
      haloRing.rotation.z = 0.25 - elapsed * 0.06;

      distantCrown.position.set(
        placed.distantCrown.baseX,
        placed.distantCrown.baseY + Math.sin(elapsed * 0.52 + 1.9) * 0.14,
        placed.distantCrown.baseZ,
      );
      distantCrown.rotation.y = -0.8 - elapsed * 0.16;

      // Subtle floating diamond accents
      diamondLeft.position.set(
        placed.diamondLeft.baseX,
        placed.diamondLeft.baseY + Math.sin(elapsed * 0.58 + 0.7) * 0.2,
        placed.diamondLeft.baseZ,
      );
      diamondLeft.rotation.y = elapsed * 0.28;
      diamondLeft.rotation.x = Math.sin(elapsed * 0.35) * 0.22;

      diamondRight.position.set(
        placed.diamondRight.baseX,
        placed.diamondRight.baseY + Math.sin(elapsed * 0.53 + 2.4) * 0.19,
        placed.diamondRight.baseZ,
      );
      diamondRight.rotation.y = -elapsed * 0.25;
      diamondRight.rotation.z = Math.cos(elapsed * 0.3) * 0.18;

      diamondFar.position.set(
        placed.diamondFar.baseX,
        placed.diamondFar.baseY + Math.sin(elapsed * 0.49 + 4.1) * 0.16,
        placed.diamondFar.baseZ,
      );
      diamondFar.rotation.y = elapsed * 0.22;

      // Restrained upward drift for golden dust motes
      const posAttr = motes.points.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < moteCount; i++) {
        const phase = motes.seeds[i * 3];
        const xDrift = motes.seeds[i * 3 + 1];
        const ySpeed = motes.seeds[i * 3 + 2];
        const bx = moteBasePositions[i * 3];
        const by = moteBasePositions[i * 3 + 1];
        const bz = moteBasePositions[i * 3 + 2];
        const wrappedY = ((by + elapsed * ySpeed + 5.0) % 10.0) - 5.0;
        posAttr.setXYZ(
          i,
          bx + Math.sin(elapsed * 0.35 + phase) * xDrift * 2.1,
          wrappedY,
          bz,
        );
      }
      posAttr.needsUpdate = true;

      renderer.render(scene, camera);
    };

    applyResponsiveLayout(width, height);
    renderFrameAt(0);

    const readyTimer = window.setTimeout(() => setReady(true), 30);

    const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    let reduced = prefersReducedMotion.matches;
    let rafId: number | null = null;
    let elapsedSec = 0;
    let lastTimestamp = performance.now();
    let hidden = document.hidden;

    const tick = (now: number) => {
      if (reduced || hidden) {
        rafId = null;
        return;
      }
      const delta = Math.min(0.05, Math.max(0, (now - lastTimestamp) / 1000));
      lastTimestamp = now;
      elapsedSec += delta;
      renderFrameAt(elapsedSec);
      rafId = window.requestAnimationFrame(tick);
    };

    const startLoop = () => {
      if (rafId === null && !reduced && !hidden) {
        lastTimestamp = performance.now();
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const stopLoop = () => {
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
    };

    const handleMotionChange = (e: MediaQueryListEvent) => {
      reduced = e.matches;
      if (reduced) {
        stopLoop();
        renderFrameAt(elapsedSec);
      } else {
        startLoop();
      }
    };

    const handleVisibility = () => {
      hidden = document.hidden;
      if (hidden) {
        stopLoop();
      } else {
        startLoop();
      }
    };

    const handleResize = () => {
      const nextW = Math.max(host.clientWidth, window.innerWidth, 1);
      const nextH = Math.max(host.clientHeight, window.innerHeight, 1);
      const nextMobile = nextW < 768;
      camera.aspect = nextW / nextH;
      camera.updateProjectionMatrix();
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, nextMobile ? 1.5 : 2));
      renderer.setSize(nextW, nextH);
      applyResponsiveLayout(nextW, nextH);
      if (reduced || hidden) {
        renderFrameAt(elapsedSec);
      }
    };

    prefersReducedMotion.addEventListener("change", handleMotionChange);
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("resize", handleResize);

    if (!reduced && !hidden) {
      startLoop();
    }

    return () => {
      window.clearTimeout(readyTimer);
      stopLoop();
      prefersReducedMotion.removeEventListener("change", handleMotionChange);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("resize", handleResize);
      renderer.domElement.removeEventListener("webglcontextlost", handleLost);
      disposeObjectTree(scene);
      palette.dispose();
      envTarget.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [onContextLost]);

  return <div ref={hostRef} className={`rb-stage${ready ? " is-ready" : ""}`} aria-hidden="true" />;
}
