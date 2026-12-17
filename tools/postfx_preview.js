// BLÖCK CHAOS – tools/postfx_preview.js
// Preview-Harness für src/postfx.js (nur Test/Werkzeug, gehört nicht ins Spiel).
// Standalone-Szene mit derselben WebGPU-Setup wie das Spiel:
// dunkler Farbverlauf-Hintergrund, ~8 emissive Objekte (verschiedene Stärken),
// 2 Punktlichter, ein helles "Sonnen"-Sprite. Alles statisch, damit
// Playwright-Pixelstatistik Between-Captures deterministisch bleibt.
//
// Test-Hooks: window.__fx / __scene / __pulse() / __pause(v) / __refRender() /
//              __projectPx(obj) / __probes / __frames() / __ready
// Query-Param: ?q=0|1|2 erzwingt die Qualität vor dem ersten Frame.

import * as THREE from 'three';
import { WebGPURenderer, RenderPipeline } from 'three/webgpu';
import { pass } from 'three/tsl';
import { createPostFX } from '../src/postfx.js';

const params = new URLSearchParams(location.search);
const forcedQ = params.has('q')
  ? Math.max(0, Math.min(2, parseInt(params.get('q'), 10) || 0))
  : null;
// ?gl=1 erzwingt den WebGL2-Backend desselben Renderers (forceWebGL).
// ?rt=1 rendert NIE auf das Canvas (nur Offscreen-RTs) – damit überlebt das
// WebGPU-Gerät unter headless SwiftShader (Canvas-Präsentation tötet es:
// device.lost='destroyed') und Readback bleibt möglich.
const forceGL = params.get('gl') === '1';
const rtMode = params.get('rt') === '1';

async function boot() {
  // --- Renderer exakt wie im Spiel (plus preserveDrawingBuffer für drawImage) ---
  const renderer = new WebGPURenderer({
    antialias: true,
    preserveDrawingBuffer: true,
    forceWebGL: forceGL,
  });
  renderer.setPixelRatio(1); // deterministische Pixelstatistik (Spiel: min(devicePixelRatio, 2))
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.toneMapping = THREE.AgXToneMapping; // wie im Spiel gesetzt
  await renderer.init();
  if (!rtMode) document.body.appendChild(renderer.domElement);
  window.__backend = forceGL ? 'webgl2' : 'webgpu';
  window.__rtMode = rtMode;

  // Diagnose: SwiftShader kann unter Last das Gerät verlieren – Hook für Tests.
  try {
    const dev = renderer.backend && renderer.backend.device;
    if (dev && dev.lost && dev.lost.then) {
      dev.lost.then((info) => { window.__deviceLost = String((info && info.reason) || 'unknown'); });
    }
  } catch (_e) { /* ignorieren */ }

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(
    60, window.innerWidth / window.innerHeight, 0.1, 500
  );
  camera.position.set(0, 2, 14);
  camera.lookAt(0, 1.8, 0);

  // --- Hintergrund: große Kugel mit Vertex-Farbverlauf (dunkel, bleibt unter
  //     der Bloom-Schwelle). THREE.Color Konvertierung sRGB→linear übernimmt setHex. ---
  const bgGeo = new THREE.SphereGeometry(220, 32, 24);
  const bgPos = bgGeo.attributes.position;
  const bgCol = new Float32Array(bgPos.count * 3);
  const cTop = new THREE.Color(0x101828);   // dunkles Blau (oben)
  const cBottom = new THREE.Color(0x030408); // fast schwarz (unten)
  const tmp = new THREE.Color();
  for (let i = 0; i < bgPos.count; i++) {
    const t = THREE.MathUtils.clamp((bgPos.getY(i) / 220) * 0.5 + 0.5, 0, 1);
    tmp.copy(cBottom).lerp(cTop, t);
    bgCol[i * 3] = tmp.r;
    bgCol[i * 3 + 1] = tmp.g;
    bgCol[i * 3 + 2] = tmp.b;
  }
  bgGeo.setAttribute('color', new THREE.BufferAttribute(bgCol, 3));
  const bg = new THREE.Mesh(
    bgGeo,
    new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide })
  );
  scene.add(bg);

  // --- 2 Punktlichter (neutral-warm/kalt, nur dezent schattierend) ---
  const lightWarm = new THREE.PointLight(0xfff2e0, 90, 90, 2);
  lightWarm.position.set(-7, 9, 8);
  scene.add(lightWarm);
  const lightCool = new THREE.PointLight(0xe0ecff, 70, 90, 2);
  lightCool.position.set(8, 7, -3);
  scene.add(lightCool);

  // --- Emissive Objekte (verschiedene Stärken; zwei liegen UNTER der
  //     Bloom-Schwelle 0.85 und dürfen daher nicht blühen) ---
  function emissiveMat(colorHex, intensity) {
    return new THREE.MeshStandardMaterial({
      color: 0x0a0a0a,
      roughness: 0.45,
      metalness: 0.1,
      emissive: new THREE.Color(colorHex),
      emissiveIntensity: intensity,
    });
  }
  const sphereGeo = new THREE.SphereGeometry(0.55, 24, 16);
  const boxGeo = new THREE.BoxGeometry(0.9, 0.9, 0.9);

  // Hellstes Objekt: nahe am rechten Bildrand → Anker für CA- und Halo-Messung.
  // Stärken in der Größenordnung von Explosions-Flashs (Spiel: emissive ~0.9;
  // hier bewusst HDR > 1, damit Bloom/Schwelle testbar bleibt).
  const brightest = new THREE.Mesh(sphereGeo, emissiveMat(0xffe6b0, 8));
  brightest.position.set(5.5, 2.2, 7);
  scene.add(brightest);

  const defs = [
    // [Geometrie, Farbe, Intensität, x, y, z]
    [boxGeo, 0x40e0ff, 2.2, -6.5, 1.6, 3],   // Cyan-Würfel (blüht knapp)
    [sphereGeo, 0xff40c0, 1.6, -3.0, 3.6, 0], // Magenta (unten Schwelle)
    [boxGeo, 0x50ff80, 1.2, 0.5, 1.2, 2],    // Grün-Würfel (knapp darüber)
    [sphereGeo, 0xff8020, 2.5, 3.0, 4.2, -2], // Orange (blüht)
    // Blau: UNTERHALB der Bloom-Schwelle (0.85) und bildseitig isoliert
    // (unten links, weit weg von anderen hellen Objekten) ⇒ No-Bloom-Check.
    [sphereGeo, 0x3060ff, 0.6, -4.0, -3.0, 5],
    [sphereGeo, 0xffffff, 2.5, 1.8, 2.6, -1], // Weiß (blüht)
    [sphereGeo, 0xff3020, 0.35, -4.5, 2.8, 6], // Dunkelrot – UNTER Schwelle
  ];
  for (const [geo, col, inten, x, y, z] of defs) {
    const m = new THREE.Mesh(geo, emissiveMat(col, inten));
    m.position.set(x, y, z);
    scene.add(m);
  }

  // --- Helles "Sonnen"-Sprite (additiv, HDR-Farbe > 1 ⇒ blüht stark) ---
  const sunMat = new THREE.SpriteMaterial({
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    transparent: true,
  });
  sunMat.color.setRGB(3.0, 2.3, 1.7); // Linear-HDR, deutlich über der Bloom-Schwelle
  const sun = new THREE.Sprite(sunMat);
  sun.position.set(-5.5, 6.5, 2);
  sun.scale.setScalar(1.8);
  scene.add(sun);

  // --- Post-FX unter Test: THREE-Namespace um RenderPipeline erweitern
  //     (core-'three' exportiert RenderPipeline nicht – nur 'three/webgpu'). ---
  const fx = createPostFX({ ...THREE, RenderPipeline }, renderer, scene, camera);
  if (forcedQ !== null) fx.setQuality(forcedQ);

  // --- Referenz: bloße Pipeline OHNE Effekte (gleicher AgX-Pfad am Quad).
  //     Dient dem Nachweis, dass es KEIN doppeltes Tone Mapping gibt:
  //     __refRender() und __fx.render() müssen etwa gleich hell sein. ---
  const refPass = pass(scene, camera);
  const refPipeline = new RenderPipeline(renderer, refPass.getTextureNode('output'));

  // --- Schleife (statische Szene; nur das Filmkorn animiert über `time`) ---
  // rtMode: hält das Gerät warm, ohne das Canvas zu präsentieren (kleines
  // 64×64-RT reicht; Messungen laufen über die Test-Hooks).
  const keepRT = rtMode ? new THREE.RenderTarget(64, 64, { type: THREE.UnsignedByteType }) : null;
  let frames = 0;
  let last = performance.now();
  function loop() {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (keepRT) {
      // fx-Kette in ein kleines RT rendern (NIEMALS Canvas ⇒ Gerät überlebt
      // unter SwiftShader) – Puls zerfällt und `time` läuft echtzeit weiter.
      renderer.setRenderTarget(keepRT);
      fx.render(dt);
      renderer.setRenderTarget(null);
    } else {
      fx.render(dt);
    }
    frames++;
  }
  renderer.setAnimationLoop(loop);

  window.addEventListener('resize', () => {
    renderer.setSize(window.innerWidth, window.innerHeight);
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    fx.setSize(window.innerWidth, window.innerHeight);
  });

  // --- Test-Hooks ---
  window.__fx = fx;
  window.__scene = scene;
  window.__camera = camera;
  window.__renderer = renderer;
  window.__pulse = (s = 1) => fx.pulse(s);
  window.__setQuality = (q) => fx.setQuality(q);
  window.__frames = () => frames;
  window.__pause = (v) => {
    if (v) {
      renderer.setAnimationLoop(null);
    } else {
      last = performance.now();
      renderer.setAnimationLoop(loop);
    }
  };
  window.__refRender = () => refPipeline.render();
  window.__directRender = () => renderer.render(scene, camera);
  window.__projectPx = (obj) => {
    const v = new THREE.Vector3();
    obj.getWorldPosition(v).project(camera);
    return {
      x: (v.x * 0.5 + 0.5) * renderer.domElement.width,
      y: (-v.y * 0.5 + 0.5) * renderer.domElement.height,
    };
  };
  window.__probes = { brightest, sun, dim: scene.children.find((o) => o.material && o.material.emissive && o.material.emissive.getHex() === 0x3060ff) };
  // Test-Hooks für die Playwright-Pixelverifikation: Referenz-Pipeline +
  // Namespace (headless liest das WebGPU-Canvas nicht zurück → Messung läuft
  // über Offscreen-RenderTargets, siehe tools-Testskript).
  window.__refPipeline = refPipeline;
  window.__THREE = THREE;
  window.__ready = true;
}

boot().catch((err) => {
  console.error('preview boot failed:', err);
  window.__bootError = String((err && err.message) || err);
  window.__ready = true; // Tests sollen nicht hängenbleiben, sondern melden
});
