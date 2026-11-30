# Rally Point

A simple food and water tracker for your group, for Umbrel. Independent community app, not affiliated with Umbrel.

It answers one question: **do you have enough food and water stored, and for how many days?**

**What it does**
- **Group:** just a name and an age. Calories and water needs are worked out from the age.
- **Food:** name, how many, servings per package, calories per serving (all on the Nutrition Facts label) and an optional best-by date. Expired food is flagged and left out of the totals.
- **Water:** containers you have filled, and how many gallons each holds.
- **Console:** days of food, days of water, and how much more you need to reach your goal. Two home-screen widgets.
- **Homestead:** save your location (ZIP or city) to see when to start seeds, plant and harvest. Add animals (hens, goats, cows, pigs, bees and more) to see what they make each month and how many days of food that covers. The **Animal feed** tab tracks the feed you store (bags, bales, buckets) against what each kind of animal eats, with grazing counted in the growing season and also with none.
- **Water and usage:** a day-by-day water model with your group's daily use, animal and garden water, and rain refill that never exceeds a tank's size. The Console shows what your group uses per day, week and month. **Fuel** tracks firewood, propane and gas, and **Water treatment** tracks bleach, filters and tablets.
- **Info:** water treatment methods with a bleach dose calculator, and common radio frequencies. Works offline.
- Four looks, backup and restore.

## Install
Umbrel Settings → App Store → ⋯ → Community App Stores → add `https://github.com/PatriotCrypto/umbrel-patriot-apps`.

## Privacy
- All data stays on your Umbrel in `${APP_DATA_DIR}/data`. No accounts, no telemetry.
- The only network feature is optional and starts only when you press **Find** on the Homestead tab: the place you typed, and later its coordinates, are sent to the free [Open-Meteo](https://open-meteo.com) weather service to find your average frost dates. You can skip it and type frost dates by hand.
- Data is stored unencrypted on disk. Rely on your node's disk encryption and Umbrel login. Do not expose the app port directly.

## Upgrading from 0.4.x
Version 0.5.0 is a simplification. On first start your food, water and group members are carried over, and a complete copy of the old data file is saved as `backups/before-0.5-upgrade.json`. Power, fuel, plans, vault, library, planner and upkeep were removed. If you set up the old encrypted vault, its file (`vault.enc`) is left untouched on disk, but nothing in the app reads it any more.

## Notes on the numbers
- Adult needs default to 2,000 calories and 1 gallon of water a day (both editable). Younger children and seniors are scaled down by age.
- Animal yields are typical homestead averages. Every number can be changed when you add the animals. Meat animals are counted per year and spread over twelve months. Feed amounts are typical figures too, and pasture is counted at a cautious 4,000 pounds of forage per acre a year.
- Frost dates come from ten years of weather history and the date lows reach about 36°F, which is when frost can form on plants. The planting calendar is a starting point for a temperate garden.

## Development
```
cd app && npm install && DATA_DIR=./data node server.js   # http://localhost:3967
npm test
```

MIT licensed.
