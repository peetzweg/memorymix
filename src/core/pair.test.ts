import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanPairCode, isSlot, newPairCode, PAIR_ALPHABET, PAIR_CODE_LENGTH, showPairCode, slotOf } from "./pair";

test("newPairCode only uses the alphabet, at the right length", () => {
  for (let i = 0; i < 500; i++) {
    const code = newPairCode();
    assert.equal(code.length, PAIR_CODE_LENGTH);
    for (const c of code) assert.ok(PAIR_ALPHABET.includes(c), c);
  }
  assert.doesNotMatch(PAIR_ALPHABET, /[IL0O1]/);
});

test("cleanPairCode reads what people type", () => {
  assert.equal(cleanPairCode("k7m 2rp"), "K7M2RP");
  assert.equal(cleanPairCode(" K7M-2RP "), "K7M2RP");
  assert.equal(cleanPairCode("k 7 m - 2 r p"), "K7M2RP");
  // Letters no code has are not guessed at: the code is refused, and the person looks again.
  assert.equal(cleanPairCode("ABCDEO"), undefined);
  assert.equal(cleanPairCode("ABCDEQ"), undefined);
  assert.equal(cleanPairCode("abcdil"), undefined);
  // Not a code: wrong length, or 0 / 1 (not mapped), or other characters.
  assert.equal(cleanPairCode("K7M2R"), undefined);
  assert.equal(cleanPairCode("K7M2RPX"), undefined);
  assert.equal(cleanPairCode("K7M2R0"), undefined);
  assert.equal(cleanPairCode("K7M2R1"), undefined);
  assert.equal(cleanPairCode("K7M2R!"), undefined);
  assert.equal(cleanPairCode(""), undefined);
  const code = newPairCode();
  assert.equal(cleanPairCode(showPairCode(code).toLowerCase()), code);
});

test("slotOf is stable, a slot, and tells codes apart", async () => {
  const a = await slotOf("K7M2RP");
  assert.equal(await slotOf("K7M2RP"), a);
  assert.ok(isSlot(a));
  assert.notEqual(await slotOf("K7M2RR"), a);
  assert.doesNotMatch(a, /K7M2RP/i);
  const many = new Set(await Promise.all(Array.from({ length: 200 }, () => slotOf(newPairCode()))));
  assert.ok(many.size >= 199);
});
