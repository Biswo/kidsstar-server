// server/services/registrationParser.js — AI-7 Free-text Family Parser
'use strict';

const ANTHROPIC_URL = 'https://api.anthropic.com/v1/messages';

// Parses a free-text family description into structured fields
// Input: "I have two kids, Aavant who's 7 and Sparsh who's 2, I'm their dad"
// Output: { parent_relationship, kids: [{ name, age, dob_estimate, gender_guess }] }
async function parseFamilyDescription(text) {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY not set');

  const systemPrompt = `You extract structured family registration data from a parent's free-text description.
Return ONLY a JSON object, no other text, in this exact shape:
{
  "parent_relationship": "Father" | "Mother" | "Guardian" | "Other",
  "kids": [
    { "name": "string", "age": number, "gender_guess": "Boy" | "Girl" | "Unknown" }
  ]
}
If a field cannot be determined, use your best reasonable guess. Always return at least an empty kids array. Never include explanation text outside the JSON.`;

  const response = await fetch(ANTHROPIC_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-sonnet-4-6',
      max_tokens: 500,
      system: systemPrompt,
      messages: [{ role: 'user', content: text }],
    }),
  });

  if (!response.ok) {
    const err = await response.text();
    throw new Error(`Anthropic API error ${response.status}: ${err}`);
  }

  const data = await response.json();
  const rawText = data.content?.[0]?.text || '{}';

  let parsed;
  try {
    parsed = JSON.parse(rawText.replace(/```json|```/g, '').trim());
  } catch {
    // Fallback: empty structure, let parent fill manually
    parsed = { parent_relationship: 'Parent', kids: [] };
  }

  // Sanity defaults
  if (!Array.isArray(parsed.kids)) parsed.kids = [];
  parsed.kids = parsed.kids.slice(0, 10).map(k => ({
    name: (k.name || '').slice(0, 50),
    age: typeof k.age === 'number' ? Math.min(Math.max(k.age, 0), 25) : null,
    gender_guess: ['Boy', 'Girl'].includes(k.gender_guess) ? k.gender_guess : 'Unknown',
  }));

  return parsed;
}

module.exports = { parseFamilyDescription };
