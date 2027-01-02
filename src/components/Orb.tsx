import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { OrbPaletteDriver, EPOCH_MS, RgbVec } from './orb-palette';

// ── Preview mode (copied from nexus-console orb.component.ts) ───────────────
// The avatar's real tempo is minutes-to-hours per walk event and days per
// seasonal cycle — beautiful as a long-term drift, invisible in a sitting.
// Preview mode accelerates the driver's *simulated clock* so the full
// trajectory (walk events + diurnal / weekly / yearly drift) plays out in
// real time, from the avatar's epoch. The real slow mode is untouched: it
// stays the long-term behavior and is restored by ?orbPreview=0.
//
//   ?orbPreview=0  → normal (slow, long-term) mode
//   ?orbSpeed=N    → simulated-ms per real-ms multiplier
//                    (default 7200 = 2 avatar-hours per real second, i.e.
//                    roughly a week of avatar-time per minute of watching)
const PREVIEW_PARAMS =
  typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const PREVIEW_MODE = PREVIEW_PARAMS.get('orbPreview') !== '0';   // default ON
const PREVIEW_SPEEDUP = Math.max(60, Number(PREVIEW_PARAMS.get('orbSpeed')) || 7200);

const ORB_SIZE = 40;

export const Orb: React.FC = () => {
  const hostRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    const host = hostRef.current;
    if (!container || !host) return;

    /** Deterministic, time-driven color state — the orb's slowly evolving palette. */
    const palette = new OrbPaletteDriver();

    /** Preview-only driver: separate walk state, never touches `palette`, so
     *  toggling preview off resumes the true slow evolution undisturbed. */
    let previewDriver: OrbPaletteDriver | null = null;
    /** Real wall-clock ms when the preview clock started (fixed per load — the
     *  trajectory always replays from the avatar's epoch, deterministically). */
    let previewStartWall = 0;

    const size = ORB_SIZE;
    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setSize(size, size);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(0, 0, 3.2);

    // The shader's static palette is replaced by the driver's evolving one;
    // the driver's base colors match these originals so the avatar starts
    // where it always was and drifts from there.
    const uniforms = {
      uTime: { value: 0 },
      uColor1: { value: new THREE.Color('#cc0ae6') },
      uColor2: { value: new THREE.Color('#094dec') },
      uColor3: { value: new THREE.Color('#ffffff') },
    };

    /**
     * Palette at wall time `nowMs`, honoring preview mode.
     *
     * Normal mode: the real driver, evolving at the avatar's true (slow) pace.
     * Preview mode: a fresh driver fed a simulated clock that starts at the
     * avatar epoch and runs PREVIEW_SPEEDUP× faster than wall time — the whole
     * color trajectory plays out from birth, reproducibly (same wall time
     * every reload → same palette). Both paths are pure functions of the
     * clock, so nothing here needs persistence.
     */
    const paletteAt = (nowMs: number): RgbVec[] => {
      if (!PREVIEW_MODE) return palette.paletteAt(nowMs);
      if (!previewDriver) {
        previewDriver = new OrbPaletteDriver();
        previewStartWall = nowMs;
      }
      const simNow = EPOCH_MS + (nowMs - previewStartWall) * PREVIEW_SPEEDUP;
      return previewDriver.paletteAt(simNow);
    };

    /** Push the driver's current palette into the shader uniforms + halo. */
    const applyPalette = (nowMs: number): void => {
      const [c1, c2, c3] = paletteAt(nowMs);
      uniforms.uColor1.value.setRGB(c1.r, c1.g, c1.b);
      uniforms.uColor2.value.setRGB(c2.r, c2.g, c2.b);
      uniforms.uColor3.value.setRGB(c3.r, c3.g, c3.b);

      // Halo follows the chromatic colors (c1/c2 blended) so the glow moves
      // with the avatar. Set as a CSS var with the old purple as fallback.
      const r = Math.round(((c1.r + c2.r) / 2) * 255);
      const g = Math.round(((c1.g + c2.g) / 2) * 255);
      const b = Math.round(((c1.b + c2.b) / 2) * 255);
      host.style.setProperty('--orb-glow', `${r}, ${g}, ${b}`);
    };

    applyPalette(Date.now());

    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vPosition;
        varying vec2 vUv;
        void main() {
          vNormal = normalize(normalMatrix * normal);
          vPosition = position;
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vPosition;
        varying vec2 vUv;
        uniform float uTime;
        uniform vec3 uColor1;
        uniform vec3 uColor2;
        uniform vec3 uColor3;

        float hash(vec3 p) {
          float h = dot(p, vec3(127.1, 311.7, 74.7));
          return fract(sin(h) * 43758.5453);
        }

        float noise(vec3 p) {
          vec3 i = floor(p);
          vec3 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(
            mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x),
                mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
            mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x),
                mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y),
            f.z
          );
        }

        void main() {
          float t = uTime * 0.15;
          vec3 pos = vPosition * 1.8;
          float n  = noise(pos + t * 0.5) * 0.5 + 0.5;
          float n2 = noise(pos * 1.3 - t * 0.7) * 0.5 + 0.5;
          float n3 = noise(pos * 0.7 + t * 1.1 + vec3(5.0)) * 0.5 + 0.5;

          vec3 color = mix(uColor1, uColor2, n);
          color = mix(color, uColor3, n2 * 0.5);
          float blob = smoothstep(0.3, 0.7, n3);
          color = mix(color, color * 1.3, blob * 0.4);

          float rim = 1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0)));
          color += rim * 0.15;
          float fresnel = pow(1.0 - abs(dot(vNormal, vec3(0.0, 0.0, 1.0))), 3.0);
          color += vec3(0.2, 0.15, 0.4) * fresnel * 0.3;

          gl_FragColor = vec4(color, 1.0);
        }
      `,
    });

    const geometry = new THREE.SphereGeometry(1.0, 48, 48);
    const sphere = new THREE.Mesh(geometry, material);
    scene.add(sphere);

    const ambient = new THREE.AmbientLight(0x222244, 0.5);
    scene.add(ambient);

    const clock = new THREE.Clock();
    let animationId = 0;

    const animate = () => {
      animationId = requestAnimationFrame(animate);
      const elapsed = clock.getElapsedTime();
      uniforms.uTime.value = elapsed * 2.0;
      sphere.rotation.y += 0.005;
      sphere.rotation.x += 0.001;
      // The palette evolves on minute/hour scales — refresh it a few times per
      // second (cheap) so seasonal drift stays continuous while the walk only
      // advances when a new time-tick fires.
      applyPalette(Date.now());
      renderer.render(scene, camera);
    };

    animate();

    return () => {
      cancelAnimationFrame(animationId);
      sphere.geometry.dispose();
      if (Array.isArray(sphere.material)) {
        sphere.material.forEach((m) => m.dispose());
      } else {
        sphere.material.dispose();
      }
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={hostRef}
      id="toolbar-orb"
      title="Nexus avatar"
      className="flex items-center justify-center flex-shrink-0"
      style={{ width: ORB_SIZE, height: ORB_SIZE }}
    >
      <div
        ref={containerRef}
        className="orb-canvas-container"
        style={{
          width: ORB_SIZE,
          height: ORB_SIZE,
          borderRadius: '50%',
          overflow: 'hidden',
          flexShrink: 0,
          boxShadow:
            '0 0 12px rgba(var(--orb-glow, 108, 99, 255), 0.3), inset 0 0 8px rgba(var(--orb-glow, 108, 99, 255), 0.05)',
          transition: 'box-shadow 300ms ease',
        }}
      />
    </div>
  );
};
