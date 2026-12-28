// When the user gives reference images, the image model must copy them faithfully and change only what the
// user's own words ask for. These rules go after the user's prompt (never before it, never instead of it).
export const FAITHFUL_RULES = `

REFERENCE RULES (highest priority): the reference image is the only source of truth. Reproduce it exactly: same subject, design, structure, composition, proportions, angles, positions, outlines, camera angle, perspective, framing, style, colours, textures, patterns, faces, bodies, clothing, objects and background, with every small detail. Change ONLY what the instructions above explicitly ask for, exactly as written. Do not add, remove, replace, restyle or reinterpret anything else, and add no creativity of your own. Anyone comparing the two must see the same image.`;

/** The prompt the model gets: the user's words unchanged, then the rules if they fit the model's prompt limit. */
export function faithfulPrompt(prompt, hasRefs, max = 100000) {
  if (!hasRefs) return prompt;
  const out = (prompt || "Reproduce the reference image exactly.") + FAITHFUL_RULES;
  return out.length <= max ? out : prompt;
}
