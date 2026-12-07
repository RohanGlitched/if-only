/**
 * The Meniscus: one full-screen fragment shader. Two fluids of light (YES from its edge, NO from its edge)
 * meet at a living interface whose position is the probability. Every input is data:
 * seam = p (spring-smoothed), bulge = 1 h drift of p, ripples = real fills, wave speed = each world's realised vol,
 * light reach = each world's probability. On resolution the losing world loses bit depth, then drains into the seam.
 */
export const VERT = `#version 300 es
in vec2 a_pos;
void main() { gl_Position = vec4(a_pos, 0.0, 1.0); }
`;

export const FRAG = `#version 300 es
precision highp float;
out vec4 outColor;

uniform vec2 u_res;
uniform float u_dpr;
uniform float u_time;
uniform float u_seam;      // spring-smoothed seam position along the split axis, 0..1
uniform float u_prob;      // probability of YES (light reach)
uniform float u_drift;     // 1 h change in p, clamped
uniform vec2 u_vol;        // realised vol of each world, normalised 0..1
uniform float u_hover;     // -1 YES, 0 none, 1 NO (spring-smoothed)
uniform vec4 u_impacts[8]; // (side -1/1, b 0..1, amplitude, t0)
uniform float u_collapse;  // 0..1 over the fixed 1.1 s sequence
uniform float u_winner;    // -1 YES won, 1 NO won
uniform float u_theme;     // 0 night, 1 daylight
uniform float u_vertical;  // 1: seam is vertical (desktop); 0: seam is horizontal (mobile, YES on top)
uniform float u_draw;      // entrance: hairline drawn 0..1
uniform float u_light;     // entrance: world light 0..1
uniform float u_motion;    // 0 under reduced motion
uniform vec2 u_rim;        // where the interface rim starts and ends across the seam (b, 0 = top)
uniform vec3 u_bg;
uniform vec3 u_yes;
uniform vec3 u_no;
uniform vec3 u_ink;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), u.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0; float a = 0.5;
  for (int i = 0; i < 4; i++) { v += a * noise(p); p = p * 2.03 + vec2(17.0, 9.0); a *= 0.5; }
  return v;
}
// 8x8 Bayer threshold, 0..1
float bayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float bayer4(vec2 a) { return bayer2(0.5 * a) * 0.25 + bayer2(a); }
float bayer8(vec2 a) { return bayer4(0.5 * a) * 0.25 + bayer2(a); }

// polynomial smooth min (iq)
float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.0) / k; return min(a, b) - h * h * k * 0.25; }

void main() {
  vec2 frag = gl_FragCoord.xy;
  vec2 uv = frag / u_res;               // 0..1, y up
  // a: along the split axis from the YES edge; b: across it (0..1)
  float a = mix(1.0 - uv.y, uv.x, u_vertical);
  float b = mix(uv.x, 1.0 - uv.y, u_vertical);
  float La = mix(u_res.y, u_res.x, u_vertical);
  float Lb = mix(u_res.x, u_res.y, u_vertical);
  float aspect = La / Lb;
  float t = u_time;
  float vY = u_vol.x; float vN = u_vol.y;
  float vol = 0.5 * (vY + vN);

  // ---- the seam's shape ----
  float seam = u_seam;
  // bulge toward the world that is losing ground (the gaining world pushes into it), centred a little above middle
  float bulge = clamp(u_drift, -0.05, 0.05) * 0.5 * exp(-pow((b - 0.42) / 0.32, 2.0));
  seam += bulge;
  // breathing: a slow surface tension, faster when the worlds are volatile (no high-frequency wobble)
  float sp = 0.35 + 1.1 * vol;
  float breath = u_motion * (0.0011 * sin(b * 4.0 + t * 0.7 * sp) + 0.0005 * sin(b * 9.0 - t * 1.1 * sp));
  seam += breath;
  float swell = 0.0;
  // ripples from real fills: a droplet lands on its side and pushes the interface across
  for (int i = 0; i < 8; i++) {
    vec4 im = u_impacts[i];
    if (im.z <= 0.0) continue;
    float dt = t - im.w;
    if (dt < 0.0 || dt > 4.0) continue;
    float db = abs(b - im.y) * (1.0 / aspect) * 3.0;
    float wave = sin(db * 38.0 - dt * 9.0) * exp(-db * 5.0) * exp(-3.0 * dt);
    seam += u_motion * im.x * im.z * 0.018 * wave;
    swell += abs(wave) * im.z * u_motion;
  }
  // hover pulls the meniscus toward the pointer's world (already in u_seam); the hovered world gets more light
  float hovY = clamp(-u_hover, 0.0, 1.0);
  float hovN = clamp(u_hover, 0.0, 1.0);

  // ---- collapse: dither down 0..0.41, drain 0.41..0.73, flood 0.73..1 ----
  float cDither = smoothstep(0.0, 0.41, u_collapse);
  float cDrain = smoothstep(0.41, 0.73, u_collapse);
  float cFlood = smoothstep(0.73, 1.0, u_collapse);
  float yesLoses = step(0.0, u_winner);   // winner NO => YES loses
  float noLoses = 1.0 - yesLoses;
  float collapsing = step(0.0001, u_collapse);
  // the loser drains into the seam: the seam travels to the loser's outer edge
  seam = mix(seam, mix(1.0, 0.0, yesLoses), cDrain * collapsing);

  // signed distance to the interface in "a" units, scaled to pixels on the long side
  float d = (a - seam) * aspect;  // < 0 in YES, > 0 in NO
  float k = 0.015 + 0.04 * vol;   // meniscus softness follows volatility
  // two half-plane fields joined with smin: the interface rounds into a meniscus of width k
  float fy = d;                   // distance into NO from the YES surface
  float fn = -d;
  float m = smin(fy, fn, k);      // ~0 at the interface, negative inside the blend zone
  // outside the rim's span (behind the headline and the chart) the two lights meet softly, with no edge
  float outside = 1.0 - smoothstep(u_rim.x - 0.02, u_rim.x + 0.08, b) * (1.0 - smoothstep(u_rim.y - 0.08, u_rim.y + 0.04, b));
  float kb = k + 0.22 * outside;
  float blend = smoothstep(-kb, kb, d); // 0 YES fluid .. 1 NO fluid

  // ---- world light: reach follows probability ----
  float pY = u_prob; float pN = 1.0 - u_prob;
  float reachY = (0.25 + 0.75 * pY) * mix(1.0, 1.35, hovY) * mix(1.0, 1.8, cFlood * noLoses);
  float reachN = (0.25 + 0.75 * pN) * mix(1.0, 1.35, hovN) * mix(1.0, 1.8, cFlood * yesLoses);
  float ay = a;            // distance from the YES edge
  float an = 1.0 - a;      // distance from the NO edge
  float bc = (b - 0.5) / aspect;
  // a bright core at each world's edge with a fast falloff, over a softer body whose reach is the probability
  float vf = exp(-bc * bc * 3.0);
  float LY = (0.62 * exp(-pow(ay / max(0.05, reachY * 0.44), 2.0) * 1.3) + 0.4 * exp(-pow(ay / (0.035 + 0.07 * pY), 2.0))) * vf;
  float LN = (0.62 * exp(-pow(an / max(0.05, reachN * 0.44), 2.0) * 1.3) + 0.4 * exp(-pow(an / (0.035 + 0.07 * pN), 2.0))) * vf;
  // flowing light, drifting at each world's own speed
  float tY = t * u_motion * (0.03 + 0.16 * vY);
  float tN = t * u_motion * (0.03 + 0.16 * vN);
  float nY = fbm(vec2(ay * 2.6 * aspect - tY * 3.0, b * 2.4 + tY));
  float nN = fbm(vec2(an * 2.6 * aspect - tN * 3.0, b * 2.4 - tN) + 31.0);
  LY *= 0.62 + 0.75 * nY;
  LN *= 0.62 + 0.75 * nN;
  LY *= (1.0 - blend) * (0.75 + 0.25 * pY + 0.35 * hovY) * u_light;
  LN *= blend * (0.75 + 0.25 * pN + 0.35 * hovN) * u_light;
  // light pools against the meniscus from each side
  float poolY = exp(-abs(min(d, 0.0)) / 0.045) * (1.0 - blend) * 0.22 * exp(-bc * bc * 4.0);
  float poolN = exp(-abs(max(d, 0.0)) / 0.045) * blend * 0.22 * exp(-bc * bc * 4.0);
  LY += poolY * u_light * (0.6 + 0.6 * pY);
  LN += poolN * u_light * (0.6 + 0.6 * pN);

  // ---- the loser loses bit depth (256 -> 16 -> 2 -> dark) ----
  vec2 cell = floor(frag / max(1.0, 2.0 * u_dpr));
  float th = bayer8(cell);
  float levels = mix(256.0, 2.0, cDither);
  float darken = 1.0 - smoothstep(0.25, 0.75, cDrain);
  if (collapsing > 0.5) {
    if (yesLoses > 0.5) LY = floor(LY * levels + th) / levels * darken * (1.0 - cDither * 0.25);
    else LN = floor(LN * levels + th) / levels * darken * (1.0 - cDither * 0.25);
  }

  // ---- the interface rim ----
  float drawn = 1.0 - smoothstep(u_draw * 1.08 - 0.08, u_draw * 1.08, b); // the hairline draws down from the top
  float pxd = abs(d) * Lb / max(1.0, u_dpr);       // css px from the interface
  float rimCore = exp(-pxd * pxd / 1.1);            // the white-hot core, ~1.2 px
  float rimFade = 1.0 - cFlood;
  float span = smoothstep(u_rim.x, u_rim.x + 0.07, b) * (1.0 - smoothstep(u_rim.y - 0.07, u_rim.y, b));
  float on = drawn * rimFade * span;
  // the meniscus: a luminous band whose thickness swells with the bulge and with landing fills
  float tf = 1.0 + 26.0 * abs(bulge) + 1.6 * clamp(swell, 0.0, 1.0) + 0.18 * sin(b * 3.0 + t * 0.4 * u_motion);
  float w = (0.0028 + 0.0012 * k / 0.02) * tf;                   // band half-width, in d units
  float band = exp(-pow(d / w, 2.0));
  // a chromatic edge: azure on the YES side, amber on the NO side
  float edgeY = exp(-pow((d + w * 0.95) / (w * 0.55), 2.0));
  float edgeN = exp(-pow((d - w * 0.95) / (w * 0.55), 2.0));
  float halo = exp(-abs(d) / (0.022 + k * 0.4));
  // travelling pulses along the seam, a slow heartbeat
  float pulse = pow(0.5 + 0.5 * sin(b * 7.0 - t * 1.0 * u_motion), 22.0) * band * 0.5 * u_light * u_motion;
  vec3 lightY = u_yes;
  vec3 lightN = mix(u_no, vec3(1.0, 0.74, 0.26), 0.45);          // clean golden light, hue ~41°

  vec3 col;
  if (u_theme < 0.5) {
    col = u_bg;
    // additive light; the hot cores bloom toward white so the falloff never sits in brown midtones
    col += lightY * LY * 0.44 + mix(lightY, vec3(1.0), 0.55) * pow(LY, 3.0) * 0.22;
    col += lightN * LN * 0.50 + mix(lightN, vec3(1.0), 0.45) * pow(LN, 3.0) * 0.24;
    vec3 seamCol = mix(u_yes, lightN, blend);
    col += seamCol * halo * 0.10 * on * u_light;
    col += seamCol * band * 0.42 * on * mix(0.5, 1.0, u_light);
    col += lightY * edgeY * 0.85 * on * u_light + lightN * edgeN * 0.85 * on * u_light;
    col += vec3(1.0) * (rimCore * 0.95 + pulse) * on;
    // a faint vignette keeps the eye on the worlds
    vec2 q = uv - 0.5;
    col *= 1.0 - dot(q, q) * 0.35;
  } else {
    // daylight: ink on paper-white, world light drawn as a fine Bayer dither, not a wash
    col = u_bg;
    float dY = step(th, LY * LY * 0.7) * 0.10 + LY * 0.07;
    float dN = step(th, LN * LN * 0.7) * 0.10 + LN * 0.07;
    col = mix(col, u_yes, clamp(dY, 0.0, 1.0));
    col = mix(col, u_no, clamp(dN, 0.0, 1.0));
    col = mix(col, mix(u_yes, u_no, blend), clamp(band * 0.16 * on, 0.0, 1.0));
    col = mix(col, u_yes, clamp(edgeY * 0.55 * on * u_light, 0.0, 1.0));
    col = mix(col, u_no, clamp(edgeN * 0.55 * on * u_light, 0.0, 1.0));
    col = mix(col, u_ink, clamp(rimCore * 0.9 * on, 0.0, 1.0));
  }
  // dither the output to kill banding
  col += (hash(frag + fract(t)) - 0.5) / 255.0;
  outColor = vec4(col, 1.0);
}
`;
