/** How the street lights look: white lamps, each with a bright patch right under it, and what rain does to them. */
export const STYLE = {
  /** The light's color, as the shaders take it, and its mirror image in a wet road. */
  color: 'vec3(0.95, 0.9, 0.8)',
  streak: [0.4, 0.38, 0.35] as const,
  /** On the ground: how strong the patch under the lamp is, how fast it falls off, and the weak wide light round it (its strength and falloff). */
  core: 0.92,
  tight: 9,
  wide: 0.5,
  soft: 3.2,
  /** On a wet road: what's left of a light where it's damp and where water stands, and how strong its mirror image is there. */
  wet: [0.78, 0.46] as const,
  mirror: [0.55, 1.15] as const,
  /** How far off the mirror images still show (m). */
  far: 140,
  /** The lit air under a lamp in the rain. */
  cone: 0.8,
  /** At night in the rain: how much more the sky fills in, the city's light in the wet air, and on the wet street. */
  fill: 2,
  haze: 1.5,
  ground: 0.75,
};
