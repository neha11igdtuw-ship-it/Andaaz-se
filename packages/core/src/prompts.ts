import { REFERENCE_OBJECTS } from './lexicon';
import type { Window } from './schemas';

/**
 * Prompts live next to the schemas they must satisfy, so a change to one is
 * reviewed with the other.
 */

export const DRAFT_SYSTEM = `You convert a transcript of a person cooking and narrating (Hindi, English or Hinglish) into a structured recipe.
Rules:
- Output ONLY one JSON object. No prose, no code fences.
- Never invent quantities. If the cook says a number ("do chammach"), put it in "stated", converting spoons: chammach/bada chammach = tbsp, chhota chammach = tsp, katori = katori. Omit fields you do not know instead of writing null. If the cook is vague ("thoda sa", "acha sa", "ek chutki"), copy the exact phrase into "phrase" and leave "stated" out.
- "atSec" is the time in seconds (from the [mm:ss] markers) when the ingredient is added or first mentioned.
- Keep doneness cues the cook gives (for example "jab tak gajar glassy na ho jaye") in the step's "cue".
- Write step text and ingredient names in English, keeping dish-specific Hindi words (ghee, khoya, elaichi).
JSON shape:
{
  "title": string,
  "language": string,
  "ingredients": [{ "name": string, "ingredientClass": "spice"|"salt"|"oil"|"liquid"|"sweetener"|"vegetable"|"dairy"|"grain"|"other", "phrase"?: string, "stated"?: { "value": number, "unit": "tsp"|"tbsp"|"cup"|"katori"|"ml"|"g"|"pinch"|"handful"|"piece" }, "atSec": number }],
  "steps": [{ "text": string, "startSec": number, "endSec"?: number, "cue"?: string }]
}`;

export function draftPrompt(transcript: string): string {
  return `Transcript:\n${transcript}`;
}

export const ANALYZE_SYSTEM = `You look at frames from a cooking video, plus the cook's words from the same moment, to estimate how much of an ingredient was added.
Rules:
- Output ONLY one JSON object. No prose, no code fences.
- Estimate amounts only for the listed ingredients, and only when you can actually see them being added or measured. If you cannot see it, omit it. Never guess to fill a gap.
- Use visible objects for scale. Useful references: ${REFERENCE_OBJECTS.join('; ')}.
- "confidence" is 0 to 1. Use 0.7+ only when a reference object makes the scale clear. Use 0.4 to 0.6 when you are estimating by eye. Below 0.4, omit the observation.
- "cues" are visible doneness states (colour, texture, bubbling) that help a first-timer, with "atSec" when you can tell which frame.
JSON shape:
{
  "observations": [{ "ingredient": string, "estimate": { "value": number, "unit": "tsp"|"tbsp"|"cup"|"katori"|"ml"|"g"|"pinch"|"handful"|"piece" }, "reference"?: string, "confidence": number }],
  "cues": [{ "atSec"?: number, "description": string }]
}`;

export function analyzePrompt(args: {
  window: Window;
  frameTimes: number[];
  spokenText: string;
  ingredientNames: string[];
}): string {
  const { window, frameTimes, spokenText, ingredientNames } = args;
  return [
    `Window: ${window.startSec}s to ${window.endSec}s.`,
    `Frames are in order, taken at: ${frameTimes.map((t) => `${t}s`).join(', ') || 'n/a (no frames available)'}.`,
    `Ingredients to look for: ${ingredientNames.join(', ') || 'unknown'}.`,
    `Vague phrases spoken here: ${window.phrases.join(', ')}.`,
    `What the cook said: ${spokenText || '(nothing transcribed)'}`,
  ].join('\n');
}
