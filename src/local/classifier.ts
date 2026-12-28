// Binary, L2-normalized word and character features. No message IDs or
// benchmark labels are used at inference time.
export function features(text: string) {
  const result = new Set<string>();
  for (const word of text.normalize("NFKC").toLowerCase().match(/\p{L}{2,}/gu) ?? []) {
    result.add("=" + word);
    const padded = "^" + word + "$";
    for (let i = 0; i + 3 <= padded.length; i++) result.add(padded.slice(i, i + 3));
  }
  return result;
}

export interface Model {
  bias: number;
  weights: Record<string, number>;
}

export function estimate(text: string, model: Model) {
  let total = 0, known = 0;
  const terms = features(text);
  for (const term of terms) {
    if (!Object.hasOwn(model.weights, term)) continue;
    total += model.weights[term]!;
    known++;
  }
  const logit = model.bias + total / Math.sqrt(Math.max(1, known));
  return { risk: 1 / (1 + Math.exp(-logit)), coverage: known / Math.max(1, terms.size) };
}
