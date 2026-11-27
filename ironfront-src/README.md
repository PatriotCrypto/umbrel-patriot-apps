# Iron Front

A session-based strength training log for Umbrel. It tells you what to do, how many sets and reps, and at what weight, then adjusts after every session.

Part of the [Patriot Apps](../README.md) community store.

## What it does

- **No schedule.** Train when you can. The app suggests the session you have gone longest without (Push, Pull, Legs, Cardio, Arms) and you can always pick another, including Core and Full body.
- **Built from your equipment.** Switch on what you own: a bench press, a barbell, dumbbells (with your real weight range), a pull-up bar, a heavy bag, a rowing machine. Everything else falls back to bodyweight moves.
- **Starting weights.** A first guess from your body weight and experience, rounded to weights you own. Change any of them; whatever you actually lift becomes your working weight.
- **Automatic progression.** Hit every set and the reps go up. Reach the top of the rep range and the weight goes up. Say it was easy and it moves faster; say it was hard and it holds. Miss twice in a row and the weight drops about ten percent to rebuild.
- **Timers.** A rest timer after each set, hold timers for planks, and round timers for the bag and rower intervals, with a beep.
- **Body.** Weight, waist, chest, shoulders, biceps and calves with change since your first entry.
- **Protein and supplements.** A daily protein target from your body weight with quick-add buttons, and check-offs for anything you take.
- **Stats.** Strength, Muscle, Stamina and Discipline bars, weekly sets per muscle with your focus muscles starred, levels, weekly streaks and achievements.
- Four looks (Vice, Chalk, Iron, Night shift), an Umbrel home-screen widget, backup and restore, and one hidden surprise.

## How the numbers work

- Each exercise has a rep range (for example 8 to 12). You start at the bottom of the range.
- All sets at the target: the target goes up by one rep (two if you said Easy, none if you said Hard).
- All sets at the top of the range: the weight goes up one step and the reps go back to the bottom.
- Out of heavier weights: reps keep climbing past the range, then a set is added.
- Estimated max uses the Epley formula (weight x (1 + reps / 30)), capped at 12 reps.
- Protein target defaults to 0.8 g per pound of body weight and can be set from 0.5 to 1.2.

## Privacy

Everything is stored in one JSON file in the app's data folder on your Umbrel, with a rolling week of daily copies. The app makes no outside connections.

## Disclaimer

General fitness guidance, not medical advice. Talk to your doctor before starting a new training plan or supplement, and stop if something hurts.

## Development

```
cd app
npm install
npm test
DATA_DIR=./data PORT=3989 node server.js
```

MIT licensed.
