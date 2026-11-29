// Fond global animé : réseau de particules type plexus / threat-map
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { useTheme } from '@/lib/theme-context';

const MOBILE_BREAKPOINT = 768;
const NODE_COUNT_DESKTOP = 56;
const NODE_COUNT_MOBILE = 24;
const CAMERA_FOV = 60;
const CAMERA_Z = 10;
const Z_SPREAD = 1.5;
const POINT_ALPHA = 0.42;
const LINK_ALPHA = 0.24;
const MIN_LINKS = 1;
const FORCED_LINK_ALPHA = 0.11;

interface PlexusSceneProps {
  accentColor: string;
  isMobile: boolean;
  reducedMotion: boolean;
}

function PlexusScene({ accentColor, isMobile, reducedMotion }: PlexusSceneProps) {
  const pointsRef = useRef<THREE.Points>(null);
  const linesRef = useRef<THREE.LineSegments>(null);
  const accentRef = useRef(new THREE.Color(accentColor));
  const mouseRef = useRef({ x: 0, y: 0 });
  const staticFrameDone = useRef(false);
  const { camera, size, invalidate } = useThree();
  const nodeCount = isMobile ? NODE_COUNT_MOBILE : NODE_COUNT_DESKTOP;

  const bounds = useMemo(() => {
    const height = 2 * Math.tan(THREE.MathUtils.degToRad(CAMERA_FOV / 2)) * CAMERA_Z;
    const width = height * (size.width / Math.max(size.height, 1));
    return { x: width / 2, y: height / 2 };
  }, [size.width, size.height]);

  // Seuil volontairement plafonné : les câbles restent locaux même avec moins de nœuds.
  const linkThreshold = useMemo(() => {
    const area = (2 * bounds.x) * (2 * bounds.y);
    return THREE.MathUtils.clamp(Math.sqrt(area / nodeCount) * 0.82, 1.05, 1.85);
  }, [bounds, nodeCount]);

  const nodes = useMemo(() => Array.from({ length: nodeCount }, () => {
    const angle = Math.random() * Math.PI * 2;
    const speed = 0.1 + Math.random() * 0.25;
    return {
      pos: new THREE.Vector3(
        (Math.random() * 2 - 1) * bounds.x,
        (Math.random() * 2 - 1) * bounds.y,
        (Math.random() * 2 - 1) * Z_SPREAD
      ),
      vel: new THREE.Vector3(Math.cos(angle) * speed, Math.sin(angle) * speed, 0),
    };
  }), [nodeCount, bounds]);

  // Chaque câble est composé de deux segments légèrement coudés, plutôt qu'une ligne droite.
  const maxSegments = (nodeCount * (nodeCount - 1)) / 2 + nodeCount * MIN_LINKS;

  const pointsGeometry = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(nodeCount * 3), 3));
    return geometry;
  }, [nodeCount]);

  const linesGeometry = useMemo(() => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxSegments * 12), 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(maxSegments * 12), 3));
    geometry.setDrawRange(0, 0);
    return geometry;
  }, [maxSegments]);

  const linkCounts = useMemo(() => new Uint16Array(nodeCount), [nodeCount]);
  const connectedPairs = useMemo(() => new Set<number>(), []);
  const scratchDistances = useMemo(() => new Float32Array(nodeCount), [nodeCount]);

  useEffect(() => () => {
    pointsGeometry.dispose();
    linesGeometry.dispose();
  }, [pointsGeometry, linesGeometry]);

  useEffect(() => {
    const onPointerMove = (event: PointerEvent) => {
      mouseRef.current.x = (event.clientX / window.innerWidth) * 2 - 1;
      mouseRef.current.y = -(event.clientY / window.innerHeight) * 2 + 1;
    };
    window.addEventListener('pointermove', onPointerMove);
    return () => window.removeEventListener('pointermove', onPointerMove);
  }, []);

  useEffect(() => {
    staticFrameDone.current = false;
    invalidate();
  }, [accentColor, reducedMotion, bounds, invalidate]);

  useFrame((state, delta) => {
    if (!pointsRef.current || !linesRef.current) return;
    if (reducedMotion && staticFrameDone.current) return;

    const step = Math.min(delta, 0.05);
    accentRef.current.set(accentColor);
    const positions = pointsGeometry.attributes.position as THREE.BufferAttribute;
    const linkPositions = linesGeometry.attributes.position as THREE.BufferAttribute;
    const linkColors = linesGeometry.attributes.color as THREE.BufferAttribute;

    for (let i = 0; i < nodeCount; i++) {
      const node = nodes[i];
      if (!reducedMotion) {
        node.pos.addScaledVector(node.vel, step);
        if (node.pos.x > bounds.x || node.pos.x < -bounds.x) node.vel.x *= -1;
        if (node.pos.y > bounds.y || node.pos.y < -bounds.y) node.vel.y *= -1;
        node.pos.x = THREE.MathUtils.clamp(node.pos.x, -bounds.x, bounds.x);
        node.pos.y = THREE.MathUtils.clamp(node.pos.y, -bounds.y, bounds.y);
      }
      positions.setXYZ(i, node.pos.x, node.pos.y, node.pos.z);
    }
    positions.needsUpdate = true;

    const thresholdSq = linkThreshold * linkThreshold;
    const accent = accentRef.current;
    let segment = 0;
    linkCounts.fill(0);
    connectedPairs.clear();

    for (let i = 0; i < nodeCount; i++) {
      for (let j = i + 1; j < nodeCount; j++) {
        const dx = nodes[j].pos.x - nodes[i].pos.x;
        const dy = nodes[j].pos.y - nodes[i].pos.y;
        const dz = nodes[j].pos.z - nodes[i].pos.z;
        const distSq = dx * dx + dy * dy + dz * dz;

        if (distSq < thresholdSq) {
          const distance = Math.sqrt(distSq);
          const intensity = (1 - distance / linkThreshold) * LINK_ALPHA;
          const bend = Math.sin(i * 12.9898 + j * 78.233) * 0.10 * (1 - distance / linkThreshold);
          const length = Math.max(Math.hypot(dx, dy), 0.001);
          const bendX = (-dy / length) * bend;
          const bendY = (dx / length) * bend;
          const base = segment * 4;
          const midX = (nodes[i].pos.x + nodes[j].pos.x) / 2 + bendX;
          const midY = (nodes[i].pos.y + nodes[j].pos.y) / 2 + bendY;
          const midZ = (nodes[i].pos.z + nodes[j].pos.z) / 2;

          linkPositions.setXYZ(base, nodes[i].pos.x, nodes[i].pos.y, nodes[i].pos.z);
          linkPositions.setXYZ(base + 1, midX, midY, midZ);
          linkPositions.setXYZ(base + 2, midX, midY, midZ);
          linkPositions.setXYZ(base + 3, nodes[j].pos.x, nodes[j].pos.y, nodes[j].pos.z);
          for (const offset of [0, 1, 2, 3]) linkColors.setXYZ(base + offset, accent.r * intensity, accent.g * intensity, accent.b * intensity);

          connectedPairs.add(i * 1024 + j);
          linkCounts[i]++;
          linkCounts[j]++;
          segment += 2;
        }
      }
    }

    for (let i = 0; i < nodeCount; i++) {
      if (linkCounts[i] >= MIN_LINKS) continue;
      for (let j = 0; j < nodeCount; j++) {
        scratchDistances[j] = j === i ? Infinity : nodes[i].pos.distanceToSquared(nodes[j].pos);
      }

      let missing = MIN_LINKS - linkCounts[i];
      while (missing > 0) {
        let nearest = -1;
        let nearestSq = Infinity;
        for (let j = 0; j < nodeCount; j++) {
          if (scratchDistances[j] < nearestSq) {
            const a = Math.min(i, j);
            const b = Math.max(i, j);
            if (!connectedPairs.has(a * 1024 + b)) {
              nearest = j;
              nearestSq = scratchDistances[j];
            }
          }
        }
        if (nearest === -1) break;

        const a = Math.min(i, nearest);
        const b = Math.max(i, nearest);
        connectedPairs.add(a * 1024 + b);
        const dx = nodes[nearest].pos.x - nodes[i].pos.x;
        const dy = nodes[nearest].pos.y - nodes[i].pos.y;
        const length = Math.max(Math.hypot(dx, dy), 0.001);
        const bend = Math.sin(i * 19.17 + nearest * 7.31) * 0.06;
        const base = segment * 4;
        const midX = (nodes[i].pos.x + nodes[nearest].pos.x) / 2 + (-dy / length) * bend;
        const midY = (nodes[i].pos.y + nodes[nearest].pos.y) / 2 + (dx / length) * bend;
        const midZ = (nodes[i].pos.z + nodes[nearest].pos.z) / 2;

        linkPositions.setXYZ(base, nodes[i].pos.x, nodes[i].pos.y, nodes[i].pos.z);
        linkPositions.setXYZ(base + 1, midX, midY, midZ);
        linkPositions.setXYZ(base + 2, midX, midY, midZ);
        linkPositions.setXYZ(base + 3, nodes[nearest].pos.x, nodes[nearest].pos.y, nodes[nearest].pos.z);
        for (const offset of [0, 1, 2, 3]) linkColors.setXYZ(base + offset, accent.r * FORCED_LINK_ALPHA, accent.g * FORCED_LINK_ALPHA, accent.b * FORCED_LINK_ALPHA);

        segment += 2;
        scratchDistances[nearest] = Infinity;
        linkCounts[i]++;
        linkCounts[nearest]++;
        missing--;
      }
    }

    linesGeometry.setDrawRange(0, segment * 2);
    linkPositions.needsUpdate = true;
    linkColors.needsUpdate = true;

    if (!reducedMotion) {
      camera.position.x += (mouseRef.current.x * 1.1 - camera.position.x) * 0.04;
      camera.position.y += (mouseRef.current.y * 0.7 - camera.position.y) * 0.04;
      camera.lookAt(0, 0, 0);
    }
    staticFrameDone.current = true;
  });

  return (
    <>
      <points ref={pointsRef} geometry={pointsGeometry}>
        <pointsMaterial color={accentColor} size={0.11} sizeAttenuation transparent opacity={POINT_ALPHA} depthWrite={false} />
      </points>
      <lineSegments ref={linesRef} geometry={linesGeometry}>
        <lineBasicMaterial vertexColors transparent opacity={1} blending={THREE.AdditiveBlending} depthWrite={false} />
      </lineSegments>
    </>
  );
}

export default function NetworkBackground() {
  const { theme } = useTheme();
  const [mounted, setMounted] = useState(false);
  const [accentColor, setAccentColor] = useState('#22d3ee');
  const [isMobile, setIsMobile] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [pageVisible, setPageVisible] = useState(true);

  useEffect(() => {
    setMounted(true);
    const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(motionQuery.matches);
    const onMotionChange = (event: MediaQueryListEvent) => setReducedMotion(event.matches);
    motionQuery.addEventListener('change', onMotionChange);

    const mobileQuery = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`);
    setIsMobile(mobileQuery.matches);
    const onMobileChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    mobileQuery.addEventListener('change', onMobileChange);

    const onVisibilityChange = () => setPageVisible(!document.hidden);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      motionQuery.removeEventListener('change', onMotionChange);
      mobileQuery.removeEventListener('change', onMobileChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const raf = requestAnimationFrame(() => {
      const styles = getComputedStyle(document.body);
      const nodeValue = styles.getPropertyValue('--node-color').trim();
      const accentValue = styles.getPropertyValue('--accent').trim();
      if (nodeValue) setAccentColor(nodeValue);
      else if (accentValue) setAccentColor(accentValue);
    });
    return () => cancelAnimationFrame(raf);
  }, [theme]);

  if (!mounted) return null;
  const frameloop = reducedMotion ? 'demand' : pageVisible ? 'always' : 'never';

  return (
    <div className="fixed inset-0 -z-10 pointer-events-none" aria-hidden="true">
      <Canvas dpr={[1, 1.75]} camera={{ position: [0, 0, CAMERA_Z], fov: CAMERA_FOV }} gl={{ antialias: true, alpha: true, powerPreference: 'low-power' }} frameloop={frameloop}>
        <PlexusScene accentColor={accentColor} isMobile={isMobile} reducedMotion={reducedMotion} />
      </Canvas>
    </div>
  );
}
