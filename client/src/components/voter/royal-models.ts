import * as THREE from "three";

export interface RoyalMaterialPalette {
  champagneGold: THREE.MeshPhysicalMaterial;
  burnishedGold: THREE.MeshPhysicalMaterial;
  softSilver: THREE.MeshPhysicalMaterial;
  subtleBronze: THREE.MeshPhysicalMaterial;
  ivoryPearl: THREE.MeshPhysicalMaterial;
  royalVelvet: THREE.MeshPhysicalMaterial;
  sapphireGem: THREE.MeshPhysicalMaterial;
  citrineGem: THREE.MeshPhysicalMaterial;
  shadowTexture: THREE.CanvasTexture;
  sparkleTexture: THREE.CanvasTexture;
  dispose: () => void;
}

function createRadialTexture(
  innerRgba: string,
  midRgba: string,
  outerRgba: string,
  size = 128,
): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const grad = ctx.createRadialGradient(
      size / 2,
      size / 2,
      0,
      size / 2,
      size / 2,
      size / 2,
    );
    grad.addColorStop(0, innerRgba);
    grad.addColorStop(0.45, midRgba);
    grad.addColorStop(1, outerRgba);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

export function createRoyalMaterials(): RoyalMaterialPalette {
  const champagneGold = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#d8b66c"),
    metalness: 0.94,
    roughness: 0.17,
    clearcoat: 0.42,
    clearcoatRoughness: 0.16,
    envMapIntensity: 1.5,
  });

  const burnishedGold = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#b48d46"),
    metalness: 0.91,
    roughness: 0.27,
    clearcoat: 0.24,
    clearcoatRoughness: 0.28,
    envMapIntensity: 1.28,
  });

  const softSilver = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#c8ced8"),
    metalness: 0.95,
    roughness: 0.19,
    clearcoat: 0.34,
    clearcoatRoughness: 0.18,
    envMapIntensity: 1.4,
  });

  const subtleBronze = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#b08a58"),
    metalness: 0.9,
    roughness: 0.25,
    clearcoat: 0.28,
    clearcoatRoughness: 0.22,
    envMapIntensity: 1.32,
  });

  const ivoryPearl = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#f7f1e6"),
    metalness: 0.06,
    roughness: 0.15,
    clearcoat: 0.8,
    clearcoatRoughness: 0.1,
    sheen: 0.4,
    sheenColor: new THREE.Color("#fff9ee"),
    envMapIntensity: 1.2,
  });

  const royalVelvet = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#16223a"),
    metalness: 0.04,
    roughness: 0.86,
    sheen: 0.72,
    sheenColor: new THREE.Color("#415887"),
    sheenRoughness: 0.65,
    envMapIntensity: 0.42,
  });

  const sapphireGem = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#1c325e"),
    metalness: 0.2,
    roughness: 0.09,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.8,
  });

  const citrineGem = new THREE.MeshPhysicalMaterial({
    color: new THREE.Color("#e5c16a"),
    metalness: 0.24,
    roughness: 0.08,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
    envMapIntensity: 1.9,
  });

  const shadowTexture = createRadialTexture(
    "rgba(116, 92, 48, 0.24)",
    "rgba(116, 92, 48, 0.08)",
    "rgba(116, 92, 48, 0)",
    128,
  );

  const sparkleTexture = createRadialTexture(
    "rgba(255, 244, 214, 0.92)",
    "rgba(216, 182, 108, 0.42)",
    "rgba(216, 182, 108, 0)",
    64,
  );

  const materials = [
    champagneGold,
    burnishedGold,
    softSilver,
    subtleBronze,
    ivoryPearl,
    royalVelvet,
    sapphireGem,
    citrineGem,
  ];

  return {
    champagneGold,
    burnishedGold,
    softSilver,
    subtleBronze,
    ivoryPearl,
    royalVelvet,
    sapphireGem,
    citrineGem,
    shadowTexture,
    sparkleTexture,
    dispose: () => {
      for (const m of materials) m.dispose();
      shadowTexture.dispose();
      sparkleTexture.dispose();
    },
  };
}

function createContactShadow(
  texture: THREE.CanvasTexture,
  radius: number,
  yOffset: number,
  opacity = 0.72,
): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    map: texture,
    transparent: true,
    opacity,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(radius * 2, radius * 2), mat);
  mesh.rotation.x = -Math.PI / 2;
  mesh.position.y = yOffset;
  return mesh;
}

function buildBeveledCrossGeometry(
  height: number,
  width: number,
  stemThickness: number,
  depth: number,
): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  const hw = width / 2;
  const hs = stemThickness / 2;
  const barCenter = height * 0.68;
  const hb = stemThickness * 0.5;

  s.moveTo(-hs, 0);
  s.lineTo(hs, 0);
  s.lineTo(hs, barCenter - hb);
  s.lineTo(hw, barCenter - hb * 1.15);
  s.lineTo(hw, barCenter + hb * 1.15);
  s.lineTo(hs, barCenter + hb);
  s.lineTo(hs, height);
  s.lineTo(-hs, height);
  s.lineTo(-hs, barCenter + hb);
  s.lineTo(-hw, barCenter + hb * 1.15);
  s.lineTo(-hw, barCenter - hb * 1.15);
  s.lineTo(-hs, barCenter - hb);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth,
    bevelEnabled: true,
    bevelThickness: depth * 0.28,
    bevelSize: stemThickness * 0.14,
    bevelSegments: 3,
    curveSegments: 8,
  });
  geo.translate(0, 0, -depth / 2);
  geo.computeVertexNormals();
  return geo;
}

function buildFleurLeafGeometry(): THREE.ExtrudeGeometry {
  const s = new THREE.Shape();
  s.moveTo(-0.18, 0);
  s.quadraticCurveTo(-0.22, 0.2, -0.07, 0.34);
  s.quadraticCurveTo(-0.02, 0.48, 0, 0.62);
  s.quadraticCurveTo(0.02, 0.48, 0.07, 0.34);
  s.quadraticCurveTo(0.22, 0.2, 0.18, 0);
  s.closePath();

  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 0.075,
    bevelEnabled: true,
    bevelThickness: 0.022,
    bevelSize: 0.018,
    bevelSegments: 3,
    curveSegments: 12,
  });
  geo.translate(0, 0, -0.0375);
  geo.computeVertexNormals();
  return geo;
}

export function buildRoyalCrown(
  palette: RoyalMaterialPalette,
  radialSegments = 56,
): THREE.Group {
  const group = new THREE.Group();

  // Molded stepped circlet band (open hollow ring with beveled lip moldings)
  const bandProfile = [
    new THREE.Vector2(0.88, -0.26),
    new THREE.Vector2(1.01, -0.26),
    new THREE.Vector2(1.045, -0.21),
    new THREE.Vector2(1.02, -0.14),
    new THREE.Vector2(0.99, -0.08),
    new THREE.Vector2(0.995, 0.14),
    new THREE.Vector2(1.04, 0.22),
    new THREE.Vector2(1.08, 0.31),
    new THREE.Vector2(1.055, 0.36),
    new THREE.Vector2(0.95, 0.36),
    new THREE.Vector2(0.92, 0.26),
    new THREE.Vector2(0.90, -0.14),
    new THREE.Vector2(0.88, -0.26),
  ];
  const band = new THREE.Mesh(
    new THREE.LatheGeometry(bandProfile, radialSegments),
    palette.champagneGold,
  );
  band.castShadow = true;
  band.receiveShadow = true;
  group.add(band);

  // Subtle recessed inner midnight-velvet royal cap cushion
  const capProfile = [
    new THREE.Vector2(0, 1.05),
    new THREE.Vector2(0.32, 1.03),
    new THREE.Vector2(0.64, 0.9),
    new THREE.Vector2(0.88, 0.62),
    new THREE.Vector2(0.94, 0.3),
    new THREE.Vector2(0.92, -0.06),
  ];
  const velvetCap = new THREE.Mesh(
    new THREE.LatheGeometry(capProfile, Math.max(24, Math.floor(radialSegments * 0.7))),
    palette.royalVelvet,
  );
  group.add(velvetCap);

  // Gold lower and upper trim moldings
  const lowerTrim = new THREE.Mesh(
    new THREE.TorusGeometry(1.025, 0.028, 12, radialSegments),
    palette.burnishedGold,
  );
  lowerTrim.rotation.x = Math.PI / 2;
  lowerTrim.position.y = -0.17;
  group.add(lowerTrim);

  const upperTrim = new THREE.Mesh(
    new THREE.TorusGeometry(1.04, 0.028, 12, radialSegments),
    palette.burnishedGold,
  );
  upperTrim.rotation.x = Math.PI / 2;
  upperTrim.position.y = 0.21;
  group.add(upperTrim);

  // Band gemstones, bezels, pearl beading, fleur peaks & alternating spikes
  const fleurGeo = buildFleurLeafGeometry();
  const bezelGeo = new THREE.TorusGeometry(0.095, 0.022, 10, 20);
  const gemGeo = new THREE.OctahedronGeometry(0.088, 1);
  const studGeo = new THREE.SphereGeometry(0.036, 12, 12);
  const pearlTipGeo = new THREE.SphereGeometry(0.066, 16, 16);
  const spikeGeo = new THREE.ConeGeometry(0.062, 0.38, 12);

  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const isMajor = i % 2 === 0;

    // Bezel-set cabochon gem on band
    const gemWrap = new THREE.Group();
    gemWrap.rotation.y = angle;
    const bezel = new THREE.Mesh(bezelGeo, palette.burnishedGold);
    bezel.position.set(0, 0.03, 1.005);
    gemWrap.add(bezel);

    const gem = new THREE.Mesh(
      gemGeo,
      isMajor ? palette.sapphireGem : palette.citrineGem,
    );
    gem.position.set(0, 0.03, 1.022);
    gem.scale.set(1.0, 1.18, 0.56);
    gemWrap.add(gem);
    group.add(gemWrap);

    // Alternating sculpted fleur-de-lis crest & pearl spire
    const crestWrap = new THREE.Group();
    crestWrap.rotation.y = angle;
    if (isMajor) {
      const leaf = new THREE.Mesh(fleurGeo, palette.champagneGold);
      leaf.position.set(0, 0.31, 0.99);
      leaf.rotation.x = -0.09;
      crestWrap.add(leaf);

      const topPearl = new THREE.Mesh(pearlTipGeo, palette.ivoryPearl);
      topPearl.position.set(0, 0.96, 0.93);
      crestWrap.add(topPearl);
    } else {
      const spike = new THREE.Mesh(spikeGeo, palette.champagneGold);
      spike.position.set(0, 0.5, 0.995);
      spike.rotation.x = -0.08;
      crestWrap.add(spike);

      const tip = new THREE.Mesh(
        new THREE.SphereGeometry(0.072, 16, 16),
        palette.ivoryPearl,
      );
      tip.position.set(0, 0.72, 0.975);
      crestWrap.add(tip);
    }
    group.add(crestWrap);
  }

  // Fine pearl beading along lower & upper circlet rims
  const beadCount = 24;
  for (let i = 0; i < beadCount; i++) {
    const a = (i / beadCount) * Math.PI * 2;
    const lowerBead = new THREE.Mesh(studGeo, palette.ivoryPearl);
    lowerBead.position.set(Math.sin(a) * 1.045, -0.17, Math.cos(a) * 1.045);
    group.add(lowerBead);

    const upperBead = new THREE.Mesh(studGeo, palette.ivoryPearl);
    upperBead.position.set(Math.sin(a) * 1.06, 0.21, Math.cos(a) * 1.06);
    group.add(upperBead);
  }

  // 4 imperial arches arching outward over the velvet cap to the top monde
  const archBeadGeo = new THREE.SphereGeometry(0.042, 12, 12);
  for (let i = 0; i < 4; i++) {
    const angle = (i / 4) * Math.PI * 2;
    const archGroup = new THREE.Group();
    archGroup.rotation.y = angle;

    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(0, 0.34, 0.95),
      new THREE.Vector3(0, 0.78, 1.02),
      new THREE.Vector3(0, 1.24, 0.72),
      new THREE.Vector3(0, 1.38, 0.31),
      new THREE.Vector3(0, 1.29, 0.02),
    ]);

    const archTube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 28, 0.056, 12, false),
      palette.champagneGold,
    );
    archGroup.add(archTube);

    // Delicate pearls along each arch spine
    for (let t = 0.16; t <= 0.84; t += 0.14) {
      const p = curve.getPointAt(t);
      const pearl = new THREE.Mesh(archBeadGeo, palette.ivoryPearl);
      pearl.position.set(p.x, p.y + 0.05, p.z + (p.z > 0.45 ? 0.03 : 0.01));
      archGroup.add(pearl);
    }

    group.add(archGroup);
  }

  // Central Monde orb + royal beveled cross finial
  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(0.145, 0.032, 12, 24),
    palette.burnishedGold,
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.y = 1.29;
  group.add(collar);

  const monde = new THREE.Mesh(
    new THREE.SphereGeometry(0.175, 24, 24),
    palette.champagneGold,
  );
  monde.position.y = 1.44;
  group.add(monde);

  const mondeBelt = new THREE.Mesh(
    new THREE.TorusGeometry(0.18, 0.018, 10, 28),
    palette.ivoryPearl,
  );
  mondeBelt.rotation.x = Math.PI / 2;
  mondeBelt.position.y = 1.44;
  group.add(mondeBelt);

  const cross = new THREE.Mesh(
    buildBeveledCrossGeometry(0.42, 0.3, 0.075, 0.058),
    palette.champagneGold,
  );
  cross.position.y = 1.59;
  group.add(cross);

  // Soft studio shadow floating beneath the crown
  group.add(createContactShadow(palette.shadowTexture, 1.35, -0.78, 0.72));

  // Center crown mass vertically around local origin
  const innerOffset = new THREE.Group();
  innerOffset.position.y = -0.35;
  while (group.children.length > 0) {
    innerOffset.add(group.children[0]);
  }
  group.add(innerOffset);

  return group;
}

export function buildKingPiece(
  palette: RoyalMaterialPalette,
  radialSegments = 48,
): THREE.Group {
  const group = new THREE.Group();

  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.68, 0),
    new THREE.Vector2(0.71, 0.05),
    new THREE.Vector2(0.68, 0.14),
    new THREE.Vector2(0.61, 0.22),
    new THREE.Vector2(0.64, 0.29),
    new THREE.Vector2(0.56, 0.36),
    new THREE.Vector2(0.46, 0.5),
    new THREE.Vector2(0.36, 0.85),
    new THREE.Vector2(0.28, 1.3),
    new THREE.Vector2(0.25, 1.6),
    new THREE.Vector2(0.44, 1.67),
    new THREE.Vector2(0.47, 1.74),
    new THREE.Vector2(0.38, 1.81),
    new THREE.Vector2(0.29, 1.88),
    new THREE.Vector2(0.38, 2.08),
    new THREE.Vector2(0.47, 2.34),
    new THREE.Vector2(0.44, 2.45),
    new THREE.Vector2(0.31, 2.55),
    new THREE.Vector2(0.16, 2.6),
    new THREE.Vector2(0.0, 2.62),
  ];

  const body = new THREE.Mesh(
    new THREE.LatheGeometry(profile, radialSegments),
    palette.softSilver,
  );
  group.add(body);

  // Subtle champagne-gold accent collar rings for luxury two-tone craftsmanship
  const baseRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.625, 0.024, 12, radialSegments),
    palette.champagneGold,
  );
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = 0.29;
  group.add(baseRing);

  const collarRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.455, 0.028, 12, radialSegments),
    palette.champagneGold,
  );
  collarRing.rotation.x = Math.PI / 2;
  collarRing.position.y = 1.72;
  group.add(collarRing);

  const crownRim = new THREE.Mesh(
    new THREE.TorusGeometry(0.445, 0.022, 10, radialSegments),
    palette.champagneGold,
  );
  crownRim.rotation.x = Math.PI / 2;
  crownRim.position.y = 2.41;
  group.add(crownRim);

  // Stepped gold cross plinth + beveled imperial cross
  const plinth = new THREE.Mesh(
    new THREE.CylinderGeometry(0.12, 0.16, 0.1, 20),
    palette.champagneGold,
  );
  plinth.position.y = 2.65;
  group.add(plinth);

  const cross = new THREE.Mesh(
    buildBeveledCrossGeometry(0.54, 0.38, 0.095, 0.072),
    palette.champagneGold,
  );
  cross.position.y = 2.68;
  group.add(cross);

  group.add(createContactShadow(palette.shadowTexture, 0.92, -0.34, 0.62));

  const innerOffset = new THREE.Group();
  innerOffset.position.y = -1.45;
  while (group.children.length > 0) {
    innerOffset.add(group.children[0]);
  }
  group.add(innerOffset);

  return group;
}

export function buildQueenPiece(
  palette: RoyalMaterialPalette,
  radialSegments = 48,
): THREE.Group {
  const group = new THREE.Group();

  const profile = [
    new THREE.Vector2(0, 0),
    new THREE.Vector2(0.62, 0),
    new THREE.Vector2(0.65, 0.05),
    new THREE.Vector2(0.62, 0.13),
    new THREE.Vector2(0.55, 0.21),
    new THREE.Vector2(0.57, 0.27),
    new THREE.Vector2(0.49, 0.35),
    new THREE.Vector2(0.4, 0.5),
    new THREE.Vector2(0.31, 0.82),
    new THREE.Vector2(0.24, 1.24),
    new THREE.Vector2(0.21, 1.5),
    new THREE.Vector2(0.38, 1.56),
    new THREE.Vector2(0.41, 1.63),
    new THREE.Vector2(0.33, 1.69),
    new THREE.Vector2(0.24, 1.76),
    new THREE.Vector2(0.36, 1.98),
    new THREE.Vector2(0.45, 2.2),
    new THREE.Vector2(0.41, 2.25),
    new THREE.Vector2(0.34, 2.22),
    new THREE.Vector2(0.23, 2.34),
    new THREE.Vector2(0.11, 2.41),
    new THREE.Vector2(0, 2.42),
  ];

  const body = new THREE.Mesh(
    new THREE.LatheGeometry(profile, radialSegments),
    palette.subtleBronze,
  );
  group.add(body);

  // Two-tone champagne-gold collar trims
  const baseRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.56, 0.022, 12, radialSegments),
    palette.champagneGold,
  );
  baseRing.rotation.x = Math.PI / 2;
  baseRing.position.y = 0.27;
  group.add(baseRing);

  const neckRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.4, 0.026, 12, radialSegments),
    palette.champagneGold,
  );
  neckRing.rotation.x = Math.PI / 2;
  neckRing.position.y = 1.61;
  group.add(neckRing);

  // Delicate scalloped coronet beads around Queen's rim
  const beadGeo = new THREE.SphereGeometry(0.056, 14, 14);
  const spireGeo = new THREE.ConeGeometry(0.044, 0.14, 10);
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2;
    const x = Math.sin(a) * 0.43;
    const z = Math.cos(a) * 0.43;

    const spire = new THREE.Mesh(spireGeo, palette.champagneGold);
    spire.position.set(x, 2.24, z);
    group.add(spire);

    const pearl = new THREE.Mesh(beadGeo, palette.ivoryPearl);
    pearl.position.set(x * 1.02, 2.33, z * 1.02);
    group.add(pearl);
  }

  // Finial pearl orb atop Queen's dome
  const finial = new THREE.Mesh(
    new THREE.SphereGeometry(0.115, 22, 22),
    palette.champagneGold,
  );
  finial.position.y = 2.5;
  group.add(finial);

  const finialGem = new THREE.Mesh(
    new THREE.SphereGeometry(0.058, 16, 16),
    palette.ivoryPearl,
  );
  finialGem.position.y = 2.61;
  group.add(finialGem);

  group.add(createContactShadow(palette.shadowTexture, 0.85, -0.34, 0.6));

  const innerOffset = new THREE.Group();
  innerOffset.position.y = -1.28;
  while (group.children.length > 0) {
    innerOffset.add(group.children[0]);
  }
  group.add(innerOffset);

  return group;
}

export function buildRoyalHaloRing(palette: RoyalMaterialPalette): THREE.Group {
  const group = new THREE.Group();

  const outer = new THREE.Mesh(
    new THREE.TorusGeometry(1.15, 0.018, 12, 72),
    palette.champagneGold,
  );
  group.add(outer);

  const inner = new THREE.Mesh(
    new THREE.TorusGeometry(0.96, 0.012, 10, 64),
    palette.burnishedGold,
  );
  inner.rotation.y = 0.4;
  inner.rotation.x = 0.25;
  group.add(inner);

  const beadGeo = new THREE.SphereGeometry(0.036, 12, 12);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const bead = new THREE.Mesh(
      beadGeo,
      i % 2 === 0 ? palette.ivoryPearl : palette.champagneGold,
    );
    bead.position.set(Math.cos(a) * 1.15, Math.sin(a) * 1.15, 0);
    group.add(bead);
  }

  return group;
}

export function buildFacetedDiamond(
  palette: RoyalMaterialPalette,
  material: THREE.Material,
): THREE.Group {
  const group = new THREE.Group();
  const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.28, 0), material);
  gem.scale.set(0.65, 1.38, 0.65);
  group.add(gem);

  const halo = new THREE.Mesh(
    new THREE.TorusGeometry(0.36, 0.011, 8, 36),
    palette.champagneGold,
  );
  halo.rotation.x = Math.PI / 2.2;
  group.add(halo);
  return group;
}

export function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const uniqueMaterials = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
      geometries.add(obj.geometry);
      if (Array.isArray(obj.material)) {
        for (const m of obj.material) uniqueMaterials.add(m);
      } else {
        uniqueMaterials.add(obj.material);
      }
    }
  });
  for (const g of geometries) g.dispose();
  for (const m of uniqueMaterials) m.dispose();
}
