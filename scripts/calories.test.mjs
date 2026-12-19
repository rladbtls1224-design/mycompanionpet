import test from "node:test";
import assert from "node:assert/strict";
import { dailyEnergy } from "../src/lib/calories.js";

const base = { stage: "adult", kg: 5, species: "dog", status: "neutered" };

for (const [species, status, kcal] of [
  ["dog", "neutered", 374], ["dog", "intact", 421],
  ["cat", "neutered", 281], ["cat", "intact", 328],
]) {
  test(`5 kg ${species} ${status}`, () => {
    assert.equal(dailyEnergy({ ...base, species, status }).kcal, kcal);
  });
}

test("do not use adult factors outside maintenance or with invalid inputs", () => {
  for (const stage of ["", "young", "mother", "senior", "other"]) {
    assert.equal(dailyEnergy({ ...base, stage }), null);
  }
  for (const kg of [0, -1, NaN, Infinity, Number.MAX_VALUE]) {
    assert.equal(dailyEnergy({ ...base, kg }), null);
  }
  assert.equal(dailyEnergy({ ...base, status: "" }), null);
  assert.equal(dailyEnergy({ ...base, species: "unknown" }), null);
});
