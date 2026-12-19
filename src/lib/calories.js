// Merck Veterinary Manual, Daily Maintenance Energy Requirements for Dogs and Cats.
export const factors = {
  dog: { neutered: 1.6, intact: 1.8 },
  cat: { neutered: 1.2, intact: 1.4 },
};

export function dailyEnergy({ species, stage, status, kg }) {
  if (stage !== "adult" || !Object.hasOwn(factors, species) ||
      !Object.hasOwn(factors[species], status) || !Number.isFinite(kg) || kg <= 0) return null;
  const factor = factors[species][status];
  const resting = 70 * kg ** 0.75;
  const kcal = Math.round(resting * factor);
  return Number.isSafeInteger(kcal) && kcal > 0 ? { kcal, factor } : null;
}
