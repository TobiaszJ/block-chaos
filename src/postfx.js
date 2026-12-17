// BLÖCK CHAOS – src/postfx.js
// Kinotechnische Postprozessierung für den WebGPURenderer:
// Bloom, chromatische Aberration (Puls bei Explosionen), Filmkorn, Vignette.
// Tone mapping (AgX) übernimmt der RenderPipeline genau einmal am Ausgabe-Quad.
//
// Vertrag:
//   createPostFX(THREE, renderer, scene, camera) -> { ok, render, setSize, pulse, setQuality }
//   - THREE muss RenderPipeline enthalten (Namespace von 'three/webgpu').
//   - render(dt) ersetzt renderer.render(scene, camera) in der Schleife; wirft NIE.
//   - ok === false ⇒ Aufrufer soll auf renderer.render(scene, camera) zurückfallen
//     (das Modul macht den Fallback intern trotzdem selbst).
//   - setQuality: 0 = aus (echter Bypass), 1 = nur Bloom, 2 = voll.
//
// Importbeschränkung: nur 'three/tsl' + three/examples/jsm/tsl/display/*.
// Kein DOM-Zugriff, keine Top-Level-Side-Effekte, komplett in try/catch gewrappt.

import { pass, uniform, vec2, Fn, smoothstep, oneMinus, uv } from 'three/tsl';
import { bloom } from 'three/examples/jsm/tsl/display/BloomNode.js';
import { chromaticAberration } from 'three/examples/jsm/tsl/display/ChromaticAberrationNode.js';
import { film } from 'three/examples/jsm/tsl/display/FilmNode.js';

// ---------- Getunte Parameter (verifiziert per Preview + Playwright-Pixelstatistik) ----------

const BLOOM_STRENGTH = 0.35;     // Bloom: moderat, geschmackvoll
const BLOOM_RADIUS = 0.4;        // Halo-Ausdehnung
const BLOOM_THRESHOLD = 0.85;    // Luminanz-Schwelle (linear HDR): nur wirklich Helliges blüht
const FILM_GRAIN = 0.05;         // Filmkorn: sehr subtil (~±2,5 % pro Pixel)
const VIGNETTE_STRENGTH = 0.18;  // Vignette: ~14 % Abdunkelung in den Ecken (linear)
const VIGNETTE_INNER = 0.42;     // wo die Abdunkelung beginnt (uv-Distanz zur Mitte)
const VIGNETTE_OUTER = 0.82;     // wo sie voll ist
const CA_SCALE = 0.6;            // CA: Skalierung (node-intern, skaliert rot/blau gegenläufig)
const CA_PULSE_PEAK = 0.6;       // CA-Stärke beim Puls-Peak ⇒ Eck-Verschiebung ~0,008 uv (subtil)
const BLOOM_PULSE_BOOST = 0.2;   // Bloom-Zuschlag beim Puls (0.35 → 0.55)
const PULSE_TAU = 0.15;          // exponentieller Zerfall: nach ~0,45–0,6 s kaum noch sichtbar

export function createPostFX(THREE, renderer, scene, camera) {
  // ----- Zustand (alles defensiv; jedes Gateway fängt ab) -----
  let ok = false;
  let pipeline = null;
  let quality = 2;          // Standard: voll
  let pulseA = 0;           // aktuelle Puls-Amplitude (0 … 1.5)
  let warned = false;       // console.warn nur einmal
  let caStrength = null;    // Uniform-Nodes (bei Erfolg gefüllt)
  let bloomStrength = null;
  let outBloomOnly = null;  // Output-Node für Qualität 1
  let outFull = null;       // Output-Node für Qualität 2

  function warnOnce(msg, err) {
    if (warned) return;
    warned = true;
    const detail = err ? ': ' + (err && err.message ? err.message : String(err)) : '';
    console.warn('[postfx] ' + msg + detail + ' – Fallback auf renderer.render().');
  }

  // Direktes Rendering – auch dieses darf nie werfen (Geräte-Verlust etc.).
  function directRender() {
    try {
      renderer.render(scene, camera);
    } catch (err) {
      warnOnce('direktes Render fehlgeschlagen (bleibt aus)', err);
      ok = false;
    }
  }

  // ----- Aufbau (kompletter Build in try/catch: jeder Fehler ⇒ ok=false) -----
  try {
    const RenderPipeline = THREE && THREE.RenderPipeline;
    if (!RenderPipeline) {
      throw new Error('THREE.RenderPipeline fehlt (Namespace von "three/webgpu" übergeben?)');
    }
    if (!renderer || !scene || !camera) throw new Error('renderer/scene/camera fehlen');

    // Szenen-Pass: rendert linear ins HDR-Target (KEIN Tone Mapping hier –
    // das macht der RenderPipeline später genau einmal am Quad).
    const scenePass = pass(scene, camera);
    const color = scenePass.getTextureNode('output');

    // Bloom liest die Original-Farbe; der Halo wird ON TOP dazuaddiert.
    bloomStrength = uniform(BLOOM_STRENGTH);
    const bloomPass = bloom(color, bloomStrength, BLOOM_RADIUS, BLOOM_THRESHOLD);
    const bloomTex = bloomPass.getTextureNode();

    // Qualität 1: nur Bloom (schlankster Nicht-Null-Pfad).
    outBloomOnly = color.add(bloomTex);

    // Qualität 2: CA auf die Szenenfarbe (echter TextureNode ⇒ kein RTT-Pass),
    // dann Bloom obendrauf, dann Filmkorn, dann Vignette als letzter Schritt.
    caStrength = uniform(0); // Basis 0 ⇒ unsichtbar; pulse() hebt sie an
    const ca = chromaticAberration(color, caStrength, vec2(0.5, 0.5), CA_SCALE);
    const withBloom = ca.add(bloomTex);
    const grain = film(withBloom, uniform(FILM_GRAIN));

    // Einfache, pure Vignette: radiale Abdunkelung von der uv-Mitte aus.
    // Bewusst nur Fn + uv (Display-Kette) – keine Mesh-NodeMaterial-Bastelei
    // (deren setupDiffuseColor hat in dieser Version einen bekannten Bug).
    const vignetteFn = Fn(() => {
      const d = uv().sub(0.5).length(); // 0 in der Mitte → ~0.707 in der Ecke
      const dark = oneMinus(smoothstep(VIGNETTE_INNER, VIGNETTE_OUTER, d).mul(VIGNETTE_STRENGTH));
      return grain.mul(dark);
    });
    outFull = vignetteFn();

    // RenderPipeline: outputColorTransform=true ⇒ renderOutput() wendet
    // renderer.toneMapping (AgX) + Farbraum-KONVERSION genau einmal an.
    // Änderungen an renderer.toneMapping werden pro Frame nachgeführt.
    pipeline = new RenderPipeline(renderer);
    pipeline.outputNode = outFull;
    pipeline.needsUpdate = true;

    ok = true;
    quality = 2;
  } catch (err) {
    ok = false;
    pipeline = null;
    outBloomOnly = null;
    outFull = null;
    warnOnce('Aufbau fehlgeschlagen', err);
  }

  // Puls-Uniforms aus der aktuellen Amplitude ableiten.
  function applyPulse() {
    if (!caStrength || !bloomStrength) return;
    caStrength.value = CA_PULSE_PEAK * pulseA;
    bloomStrength.value = BLOOM_STRENGTH + BLOOM_PULSE_BOOST * pulseA;
  }

  return {
    // Getter, damit ein späterer Fehler (ok=false) für den Caller sichtbar wird.
    get ok() { return ok; },

    // Ersetzt renderer.render(scene, camera). dt = Sekunden seit letztem Frame.
    render(dt) {
      if (!ok || quality === 0) { directRender(); return; }
      try {
        const d = (typeof dt === 'number' && dt > 0) ? Math.min(dt, 0.5) : 1 / 60;
        if (pulseA > 0) {
          pulseA *= Math.exp(-d / PULSE_TAU);
          if (pulseA < 0.002) pulseA = 0;
          applyPulse();
        }
        pipeline.render();
      } catch (err) {
        // Kompilier-/Geräte-Probleme: einmal warnen, dann für immer direkt rendern.
        ok = false;
        warnOnce('Render fehlgeschlagen', err);
        directRender();
      }
    },

    // renderer.setSize() hat der Caller schon gemacht. PassNode und BloomNode
    // skalieren sich selbst aus dem Drawing-Buffer (BloomNode.setSize läuft
    // in updateBefore jeden Frame). Die Methode existiert für den Vertrag.
    setSize(_w, _h) { /* absichtlicher No-Op – siehe Kommentar */ },

    // Kurzer CA- + Bloom-Spike (z. B. Explosion). Exponentieller Zerfall ~0,5 s.
    pulse(strength = 1) {
      try {
        const s = (typeof strength === 'number' && strength > 0) ? Math.min(strength, 1.5) : 0;
        if (s > pulseA) {
          pulseA = s;
          applyPulse();
        }
      } catch (_e) { /* darf nie werfen */ }
    },

    // 0 = aus (echter Bypass auf renderer.render), 1 = nur Bloom, 2 = voll.
    setQuality(q) {
      try {
        const n = Math.max(0, Math.min(2, q | 0));
        quality = n;
        if (ok && pipeline && n > 0) {
          pipeline.outputNode = (n === 1) ? outBloomOnly : outFull;
          pipeline.needsUpdate = true; // Quad-Material neu kompilieren lassen
        }
      } catch (err) {
        ok = false;
        warnOnce('setQuality fehlgeschlagen', err);
      }
    },
  };
}
