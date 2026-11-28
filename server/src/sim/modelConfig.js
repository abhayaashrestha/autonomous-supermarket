// Model configuration for a simulation run.
// Everything that materially shapes a run lives here. When a run starts, a deep copy of this
// object is frozen, hashed and stored in SQLite with the run, so a completed run can always be
// explained from its own configuration even if this file changes later.

export const MODEL_VERSION = 'asm-model-1.0';

export const CATEGORIES = {
  DRINKS: 'Drinks',
  SNACKS: 'Snacks & Confectionery',
  PANTRY: 'Grocery & Pantry',
  DAIRY: 'Dairy & Chilled',
  FRESH: 'Fresh Produce & Bakery',
  RTE: 'Ready-to-Eat',
  HOUSEHOLD: 'Household Essentials',
  PERSONAL: 'Personal Care & Convenience',
};

export const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function defaultModelConfig() {
  return {
    modelVersion: MODEL_VERSION,
    store: {
      name: 'Abhaya Shrestha Autonomous Market',
      location: 'Swanston Street / Melbourne Town Hall vicinity, Melbourne CBD',
      format: 'Small autonomous IGA-style supermarket (fictional, educational scenario)',
      openHour: 7, // first trading hour (07:00)
      closeHour: 23, // store closes at 23:00, last trading hour is 22:00-22:59
      simulationDays: 60,
      day1Weekday: 'Mon',
    },
    // Opening-order plan used by scripts/planOpeningInventory.js to size initial quantities from the
    // expected demand of the customer model (days of expected demand per product class).
    openingPlan: {
      freshCoverDays: 1.2, // shelf life 1-3 days
      shortLifeMaxCoverDays: 3, // shelf life 4-10 days: min(3, shelf life - buffer)
      shortLifeBufferDays: 2,
      longLifeMaxCoverDays: 6, // shelf life 11+ days: min(6, fraction x shelf life)
      longLifeShelfFraction: 0.33,
      ambientCoverDays: 16, // non-perishables: shelf plus a small backroom
      minAmbientUnits: 24, // minimum presentation stock for a ranged non-perishable line
      minLongLifeUnits: 12,
    },
    finance: {
      openingInventoryBudgetCents: 4000000, // A$40,000 maximum for opening inventory (not operating cash)
      openingCashCents: 1500000, // A$15,000 operating cash available from Day 1
    },
    traffic: {
      // Customers per day = base x day-of-week factor x weather factor x random noise.
      // Where the arrival pattern comes from. npm run calibrate-traffic -- <csv> --apply rewrites this,
      // baseDailyCustomers, dayOfWeekFactors and hourlyProfile from City of Melbourne sensor data.
      source: 'City of Melbourne Pedestrian Counting System, Swa31 (location_id 41), 2025-01-01 to 2025-12-31 (365 days), capture rate 1.5%',
      baseDailyCustomers: 547,
      dayOfWeekFactors: { Mon: 0.88, Tue: 0.95, Wed: 1, Thu: 1.05, Fri: 1.13, Sat: 1.1, Sun: 0.85 },
      dailyNoiseSd: 0.07, // multiplicative normal noise (sd 7%)
      // Day-level category preference shocks (e.g. a hot day lifts drinks, an office event lifts
      // ready-to-eat). Each category's weight inside every mission is multiplied by exp(N(0, sd))
      // for the day, which shifts demand between categories without changing customer numbers.
      categoryDailyShockSd: 0.12,
      weather: { rainProbability: 0.3, rainTrafficFactor: 0.9 },
    },
    // Share of the day's customers arriving in each trading hour.
    hourlyProfile: {
      weekday: { 7: 0.026, 8: 0.053, 9: 0.051, 10: 0.053, 11: 0.063, 12: 0.079, 13: 0.081, 14: 0.078, 15: 0.078, 16: 0.085, 17: 0.098, 18: 0.075, 19: 0.055, 20: 0.046, 21: 0.044, 22: 0.035 },
      weekend: { 7: 0.009, 8: 0.018, 9: 0.034, 10: 0.053, 11: 0.073, 12: 0.088, 13: 0.095, 14: 0.093, 15: 0.09, 16: 0.089, 17: 0.081, 18: 0.073, 19: 0.062, 20: 0.051, 21: 0.048, 22: 0.043 },
    },
    missions: {
      // Each customer has one shopping mission. The mission sets how many product picks they make
      // and which categories those picks come from.
      definitions: {
        MORNING: {
          label: 'Morning grab',
          picks: { 1: 0.5, 2: 0.35, 3: 0.15 },
          categoryWeights: { DRINKS: 0.3, FRESH: 0.3, DAIRY: 0.25, SNACKS: 0.1, RTE: 0.05 },
        },
        LUNCH: {
          label: 'Lunch',
          picks: { 1: 0.25, 2: 0.45, 3: 0.22, 4: 0.08 },
          categoryWeights: { RTE: 0.5, DRINKS: 0.3, SNACKS: 0.12, FRESH: 0.08 },
        },
        SNACK: {
          label: 'Snack & drink',
          picks: { 1: 0.55, 2: 0.35, 3: 0.1 },
          categoryWeights: { DRINKS: 0.5, SNACKS: 0.45, FRESH: 0.05 },
        },
        EVENING: {
          label: 'Evening top-up',
          picks: { 2: 0.15, 3: 0.2, 4: 0.2, 5: 0.17, 6: 0.13, 7: 0.09, 8: 0.06 },
          categoryWeights: { PANTRY: 0.3, DAIRY: 0.22, FRESH: 0.18, RTE: 0.1, DRINKS: 0.1, SNACKS: 0.05, HOUSEHOLD: 0.05 },
        },
        HOUSEHOLD: {
          label: 'Household & personal restock',
          picks: { 1: 0.25, 2: 0.3, 3: 0.22, 4: 0.15, 5: 0.08 },
          categoryWeights: { HOUSEHOLD: 0.45, PERSONAL: 0.35, PANTRY: 0.1, DRINKS: 0.05, SNACKS: 0.05 },
        },
      },
      // Mission mix by hour band. Bands cover every trading hour.
      mixByHourBand: {
        weekday: [
          { fromHour: 7, toHour: 9, mix: { MORNING: 0.62, SNACK: 0.23, LUNCH: 0.05, EVENING: 0.05, HOUSEHOLD: 0.05 } },
          { fromHour: 10, toHour: 11, mix: { MORNING: 0.15, SNACK: 0.35, LUNCH: 0.3, EVENING: 0.05, HOUSEHOLD: 0.15 } },
          { fromHour: 12, toHour: 14, mix: { MORNING: 0.03, SNACK: 0.25, LUNCH: 0.62, EVENING: 0.03, HOUSEHOLD: 0.07 } },
          { fromHour: 15, toHour: 16, mix: { MORNING: 0.0, SNACK: 0.5, LUNCH: 0.1, EVENING: 0.2, HOUSEHOLD: 0.2 } },
          { fromHour: 17, toHour: 19, mix: { MORNING: 0.0, SNACK: 0.2, LUNCH: 0.05, EVENING: 0.55, HOUSEHOLD: 0.2 } },
          { fromHour: 20, toHour: 22, mix: { MORNING: 0.0, SNACK: 0.4, LUNCH: 0.05, EVENING: 0.4, HOUSEHOLD: 0.15 } },
        ],
        weekend: [
          { fromHour: 7, toHour: 10, mix: { MORNING: 0.4, SNACK: 0.25, LUNCH: 0.1, EVENING: 0.1, HOUSEHOLD: 0.15 } },
          { fromHour: 11, toHour: 14, mix: { MORNING: 0.05, SNACK: 0.3, LUNCH: 0.45, EVENING: 0.08, HOUSEHOLD: 0.12 } },
          { fromHour: 15, toHour: 17, mix: { MORNING: 0.0, SNACK: 0.4, LUNCH: 0.1, EVENING: 0.25, HOUSEHOLD: 0.25 } },
          { fromHour: 18, toHour: 22, mix: { MORNING: 0.0, SNACK: 0.3, LUNCH: 0.05, EVENING: 0.5, HOUSEHOLD: 0.15 } },
        ],
      },
    },
    shopping: {
      // Within a category, a product is chosen in proportion to its popularity weight (catalogue data).
      // Each pick buys 1 unit, or 2 units with this category-specific probability.
      secondUnitProbability: { DRINKS: 0.18, SNACKS: 0.15, PANTRY: 0.15, DAIRY: 0.08, FRESH: 0.3, RTE: 0.06, HOUSEHOLD: 0.05, PERSONAL: 0.03 },
      // If the chosen product has no sellable stock, the customer substitutes within the same
      // category with this probability; otherwise the demand is recorded as a lost sale.
      substitutionProbability: 0.5,
      // Date-checking shoppers: for perishable lines with more than one lot on the shelf, this share
      // of purchases takes the newest stock instead of the oldest (the store intends FIFO, shoppers
      // do not always comply). This is the main driver of write-off on 2-10 day lines.
      freshestFirstProbability: 0.25,
      // Weather-driven add-on: on rainy days some customers add an umbrella regardless of mission.
      weatherAddOn: { productId: 'X06', rainProbabilityPerCustomer: 0.015, dryProbabilityPerCustomer: 0.0005 },
    },
    brain: {
      leadTimeDays: 1,
      demandWindowDays: 7, // rolling window for observed demand (first-choice sales + unmet requests)
      priorBlendDays: 7, // planning estimate is blended out over the first 7 trading days
      classes: {
        FRESH_DAILY: {
          label: 'Short-life fresh (shelf life 1-3 days)',
          maxShelfLife: 3,
          initialFreshFactor: 1.1, // order tomorrow's forecast x factor, less usable carry-over
          minFactor: 0.8,
          maxFactor: 1.4,
          factorStep: 0.05,
          reviewEveryDays: 7,
          writeOffRateHigh: 0.15, // weekly review: cut factor if write-off rate above this
          soldOutDaysHigh: 3, // weekly review: raise factor if sold out on >= this many days...
          writeOffRateLowForIncrease: 0.08, // ...and write-off rate below this
        },
        SHORT_LIFE: { label: 'Short-life perishable (4-10 days)', maxShelfLife: 10, reorderPointDays: 1.5, targetCoverDays: 3, shelfLifeBufferDays: 2 },
        LONG_LIFE: { label: 'Long-life perishable (11+ days)', reorderPointDays: 2.5, targetCoverDays: 6, maxShelfLifeFraction: 0.33 },
        AMBIENT: { label: 'Non-perishable (ambient)', reorderPointDays: 3, targetCoverDays: 7 },
      },
      slowMover: { fromDay: 7, coverDaysThreshold: 21, clearBelowFraction: 0.75, reminderEveryDays: 7 },
      cash: { minimumReserveCents: 100000, lowCashWarningCents: 300000 },
      priorityOrder: ['SOLD_OUT', 'FRESH_DAILY', 'LOW_STOCK'],
    },
  };
}

export function productClass(product, brainConfig) {
  if (!product.perishable) return 'AMBIENT';
  const L = product.shelf_life_days;
  if (L <= brainConfig.classes.FRESH_DAILY.maxShelfLife) return 'FRESH_DAILY';
  if (L <= brainConfig.classes.SHORT_LIFE.maxShelfLife) return 'SHORT_LIFE';
  return 'LONG_LIFE';
}

export function weekdayOf(day, config) {
  const start = WEEKDAYS.indexOf(config.store.day1Weekday);
  return WEEKDAYS[(start + day - 1) % 7];
}

export function isWeekend(weekday) {
  return weekday === 'Sat' || weekday === 'Sun';
}
