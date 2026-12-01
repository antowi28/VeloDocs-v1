import * as THREE from 'three';
import { DisciplineCode, ModelElementInfo } from '../types/velodocs';

export function buildProceduralBimScene(
  elements: ModelElementInfo[],
  registerGroup: (
    id: string,
    level: string,
    discipline: DisciplineCode,
    grp: THREE.Object3D
  ) => void
) {
  if (elements.length === 0) return;

  const findOrId = (id: string) => elements.find((e) => e.id === id);
  const hasBuiltIn = Boolean(findOrId('ST-FDN-01') && findOrId('AR-CW-L01'));

  if (!hasBuiltIn) {
    const baseLevelOrder: Record<string, number> = {
      B2: -2,
      B1: -1,
      L00: 0,
      GF: 0,
      L01: 1,
      L02: 2,
      L03: 3,
      L04: 4,
      L05: 5,
      RF: 99,
    };
    const distinctLevels = Array.from(new Set(elements.map((e) => e.level || 'L01'))).sort(
      (a, b) => {
        const oa = baseLevelOrder[a] ?? 50;
        const ob = baseLevelOrder[b] ?? 50;
        return oa !== ob ? oa - ob : a.localeCompare(b);
      }
    );
    const levelToIndex = new Map<string, number>();
    distinctLevels.forEach((lvl, idx) => levelToIndex.set(lvl, idx));

    elements.forEach((el, idx) => {
      const grp = new THREE.Group();
      grp.name = el.id;
      const lvlIdx = levelToIndex.get(el.level || 'L01') ?? 0;
      const col = idx % 5;
      const row = Math.floor(idx / 5) % 4;
      const color =
        el.discipline === 'ST'
          ? 0x475569
          : el.discipline === 'ME'
            ? 0x0284c7
            : el.discipline === 'EL'
              ? 0xd97706
              : 0x94a3b8;
      const mat = new THREE.MeshStandardMaterial({
        color,
        roughness: el.discipline === 'ME' ? 0.3 : 0.72,
        metalness: el.discipline === 'ME' ? 0.65 : 0.15,
      });

      const clsUpper = el.ifcClass.toUpperCase();
      const isBeam = clsUpper.includes('BEAM') || clsUpper.includes('DUCT');
      const isSlab = clsUpper.includes('SLAB') || clsUpper.includes('ROOF');
      const geom = isSlab
        ? new THREE.BoxGeometry(5.2, 0.35, 3.8)
        : isBeam
          ? new THREE.BoxGeometry(4.8, 0.45, 0.45)
          : new THREE.BoxGeometry(1.1, 3.2, 1.1);
      const mesh = new THREE.Mesh(geom, mat);
      mesh.position.set((col - 1.5) * 5.2, lvlIdx * 3.8 + (isSlab ? 0 : 1.6), (row - 1) * 4.5);
      grp.add(mesh);

      const cap = new THREE.Mesh(
        new THREE.BoxGeometry(isSlab ? 5.3 : 1.25, 0.12, isSlab ? 3.9 : 1.25),
        new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.4, metalness: 0.5 })
      );
      cap.position.copy(mesh.position);
      cap.position.y += isSlab ? 0.2 : 1.65;
      grp.add(cap);

      registerGroup(el.id, el.level, el.discipline, grp);
    });
    return;
  }

  const concreteMat = new THREE.MeshStandardMaterial({
    color: 0x64748b,
    roughness: 0.85,
    metalness: 0.05,
  });
  const concreteLightMat = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    roughness: 0.78,
    metalness: 0.05,
  });
  const steelDarkMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.35,
    metalness: 0.78,
  });
  const trussBlueMat = new THREE.MeshStandardMaterial({
    color: 0x3b82f6,
    roughness: 0.32,
    metalness: 0.72,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.38,
    depthWrite: false,
  });
  const ductMat = new THREE.MeshStandardMaterial({
    color: 0x0284c7,
    roughness: 0.28,
    metalness: 0.82,
  });
  const elecAmberMat = new THREE.MeshStandardMaterial({
    color: 0xd97706,
    roughness: 0.4,
    metalness: 0.55,
  });

  const colXs = [-9, -3, 3, 9];
  const rowZs = [-5.5, 0, 5.5];

  const fdnGroup = new THREE.Group();
  const raft = new THREE.Mesh(new THREE.BoxGeometry(22, 0.5, 14), concreteMat);
  raft.position.y = -0.5;
  fdnGroup.add(raft);
  colXs.forEach((x) => {
    rowZs.forEach((z) => {
      const pileCap = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.45, 1.4), steelDarkMat);
      pileCap.position.set(x, -0.1, z);
      fdnGroup.add(pileCap);
    });
  });
  registerGroup('ST-FDN-01', 'L00', 'ST', fdnGroup);

  const colL00Group = new THREE.Group();
  colXs.forEach((x) => {
    rowZs.forEach((z) => {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.65, 3.8, 0.65), concreteMat);
      col.position.set(x, 1.9, z);
      colL00Group.add(col);
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.25, 0.9), steelDarkMat);
      plinth.position.set(x, 0.12, z);
      colL00Group.add(plinth);
    });
  });
  registerGroup('ST-COL-L00', 'L00', 'ST', colL00Group);

  const slbL01Group = new THREE.Group();
  const l1Slab = new THREE.Mesh(new THREE.BoxGeometry(21.4, 0.28, 13.4), concreteLightMat);
  l1Slab.position.y = 3.9;
  slbL01Group.add(l1Slab);
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.16, 2.6), steelDarkMat);
  canopy.position.set(0, 3.5, 7.6);
  slbL01Group.add(canopy);
  registerGroup('AR-SLB-L01', 'L01', 'AR', slbL01Group);

  const cwGroup = new THREE.Group();
  const northGlass = new THREE.Mesh(new THREE.BoxGeometry(17.8, 3.6, 0.1), glassMat);
  northGlass.position.set(0, 5.85, -5.5);
  cwGroup.add(northGlass);
  const southGlass = new THREE.Mesh(new THREE.BoxGeometry(17.8, 3.6, 0.1), glassMat);
  southGlass.position.set(0, 5.85, 5.5);
  cwGroup.add(southGlass);
  for (let mx = -9; mx <= 9; mx += 1.5) {
    const mullionN = new THREE.Mesh(new THREE.BoxGeometry(0.1, 3.7, 0.18), steelDarkMat);
    mullionN.position.set(mx, 5.85, -5.5);
    cwGroup.add(mullionN);
    const mullionS = new THREE.Mesh(new THREE.BoxGeometry(0.1, 3.7, 0.18), steelDarkMat);
    mullionS.position.set(mx, 5.85, 5.5);
    cwGroup.add(mullionS);
  }
  registerGroup('AR-CW-L01', 'L01', 'AR', cwGroup);

  const coreGroup = new THREE.Group();
  const coreBox = new THREE.Mesh(new THREE.BoxGeometry(4.4, 11.2, 3.6), concreteLightMat);
  coreBox.position.set(0, 5.6, 0);
  coreGroup.add(coreBox);
  const coreBand = new THREE.Mesh(new THREE.BoxGeometry(4.55, 0.35, 3.75), steelDarkMat);
  coreBand.position.set(0, 11.0, 0);
  coreGroup.add(coreBand);
  registerGroup('AR-CORE-01', 'L01', 'AR', coreGroup);

  const elGroup = new THREE.Group();
  const mdp = new THREE.Mesh(new THREE.BoxGeometry(2.2, 2.0, 0.9), elecAmberMat);
  mdp.position.set(-5.8, 4.95, -1.8);
  elGroup.add(mdp);
  const ladder = new THREE.Mesh(new THREE.BoxGeometry(12.5, 0.14, 0.45), elecAmberMat);
  ladder.position.set(0.5, 7.1, -1.8);
  elGroup.add(ladder);
  registerGroup('EL-MDP-L01', 'L01', 'EL', elGroup);

  const colL01Group = new THREE.Group();
  colXs.forEach((x) => {
    rowZs.forEach((z) => {
      const col = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3.8, 0.5), steelDarkMat);
      col.position.set(x, 5.95, z);
      colL01Group.add(col);
    });
  });
  registerGroup('ST-COL-L01', 'L02', 'ST', colL01Group);

  const bmGroup = new THREE.Group();
  rowZs.forEach((z) => {
    const girder = new THREE.Mesh(new THREE.BoxGeometry(18.6, 0.48, 0.34), steelDarkMat);
    girder.position.set(0, 7.75, z);
    bmGroup.add(girder);
  });
  colXs.forEach((x) => {
    const crossBeam = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.42, 11.4), steelDarkMat);
    crossBeam.position.set(x, 7.75, 0);
    bmGroup.add(crossBeam);
  });
  registerGroup('ST-BM-L02', 'L02', 'ST', bmGroup);

  const slbL02Group = new THREE.Group();
  const l2Slab = new THREE.Mesh(new THREE.BoxGeometry(21.4, 0.24, 13.4), concreteLightMat);
  l2Slab.position.y = 8.1;
  slbL02Group.add(l2Slab);
  registerGroup('ST-SLB-L02', 'L02', 'ST', slbL02Group);

  const ductGroup = new THREE.Group();
  const mainTrunk = new THREE.Mesh(new THREE.BoxGeometry(16.5, 0.45, 0.7), ductMat);
  mainTrunk.position.set(0, 8.75, 2.8);
  ductGroup.add(mainTrunk);
  [-6, 0, 6].forEach((bx) => {
    const branch = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.35, 5.6), ductMat);
    branch.position.set(bx, 8.75, 0.1);
    ductGroup.add(branch);
  });
  registerGroup('ME-DUCT-L02', 'L02', 'ME', ductGroup);

  const trussGroup = new THREE.Group();
  colXs.forEach((x) => {
    rowZs.forEach((z) => {
      const upperPost = new THREE.Mesh(new THREE.BoxGeometry(0.4, 3.1, 0.4), steelDarkMat);
      upperPost.position.set(x, 9.75, z);
      trussGroup.add(upperPost);
    });
    const leftChord = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 6.2), trussBlueMat);
    leftChord.position.set(x, 11.9, -2.9);
    leftChord.rotation.x = -0.22;
    trussGroup.add(leftChord);

    const rightChord = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 6.2), trussBlueMat);
    rightChord.position.set(x, 11.9, 2.9);
    rightChord.rotation.x = 0.22;
    trussGroup.add(rightChord);
  });
  const ridgeBeam = new THREE.Mesh(new THREE.BoxGeometry(19.2, 0.32, 0.32), trussBlueMat);
  ridgeBeam.position.set(0, 12.55, 0);
  trussGroup.add(ridgeBeam);
  registerGroup('ST-RF-TRUSS', 'RF', 'ST', trussGroup);

  const cladGroup = new THREE.Group();
  const roofMat = new THREE.MeshStandardMaterial({
    color: 0x475569,
    roughness: 0.42,
    metalness: 0.6,
    transparent: true,
    opacity: 0.72,
  });
  const slopeN = new THREE.Mesh(new THREE.BoxGeometry(21.6, 0.14, 7.1), roofMat);
  slopeN.position.set(0, 12.15, -3.35);
  slopeN.rotation.x = -0.22;
  cladGroup.add(slopeN);

  const slopeS = new THREE.Mesh(new THREE.BoxGeometry(21.6, 0.14, 7.1), roofMat);
  slopeS.position.set(0, 12.15, 3.35);
  slopeS.rotation.x = 0.22;
  cladGroup.add(slopeS);
  registerGroup('AR-RF-CLAD', 'RF', 'AR', cladGroup);

  const chillerGroup = new THREE.Group();
  const skid = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.25, 2.4), steelDarkMat);
  skid.position.set(5.5, 11.3, -2.6);
  chillerGroup.add(skid);
  const body = new THREE.Mesh(new THREE.BoxGeometry(4.0, 1.4, 2.0), ductMat);
  body.position.set(5.5, 12.1, -2.6);
  chillerGroup.add(body);
  [4.3, 6.7].forEach((fx) => {
    const fan = new THREE.Mesh(new THREE.CylinderGeometry(0.65, 0.65, 0.35, 18), steelDarkMat);
    fan.position.set(fx, 12.95, -2.6);
    chillerGroup.add(fan);
  });
  registerGroup('ME-CHLR-RF', 'RF', 'ME', chillerGroup);
}
