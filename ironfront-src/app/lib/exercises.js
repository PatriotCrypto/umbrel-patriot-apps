'use strict';
/**
 * The exercise library.
 *  equip : what you need. bench = bench press station, barbell = bar and plates, db = dumbbells,
 *          pullup = pull-up bar, bag = heavy bag, rower = rowing machine, body = nothing.
 *  kind  : weight (weight x reps), reps (bodyweight reps), time (hold, seconds), cardio.
 *  range : rep (or second) range the progression works inside.
 *  start : starting weight for a beginner as a fraction of body weight (dumbbells: per hand).
 *  rest  : seconds between sets.
 *  m     : muscles, primary first. Used for the weekly per-muscle tally.
 */
const EX = [
  // ---- push
  { id: 'bench', name: 'Bench press', equip: 'bench', kind: 'weight', range: [6, 10], sets: 4, start: 0.5, rest: 120, m: ['chest', 'triceps', 'shoulders'], key: true, cue: 'Feet planted, shoulder blades pinched. Lower to mid-chest, press up and slightly back.' },
  { id: 'db_press', name: 'Dumbbell floor press', equip: 'db', kind: 'weight', range: [8, 12], sets: 3, start: 0.17, rest: 90, m: ['chest', 'triceps'], cue: 'On your back, elbows at 45 degrees. Touch upper arms to the floor, pause, press.' },
  { id: 'pushup', name: 'Push-up', equip: 'body', kind: 'reps', range: [8, 25], sets: 3, startReps: 8, rest: 75, m: ['chest', 'triceps', 'shoulders'], cue: 'Body in one line, chest to the floor, lock out at the top.' },
  { id: 'db_ohp', name: 'Dumbbell shoulder press', equip: 'db', kind: 'weight', range: [8, 12], sets: 4, start: 0.13, rest: 90, m: ['shoulders', 'triceps'], key: true, cue: 'Seated or standing, ribs down. Press straight up, lower to ear height.' },
  { id: 'pike_pushup', name: 'Pike push-up', equip: 'body', kind: 'reps', range: [6, 15], sets: 3, startReps: 6, rest: 75, m: ['shoulders', 'triceps'], cue: 'Hips high in an upside-down V. Lower the top of your head toward the floor.' },
  { id: 'lateral', name: 'Lateral raise', equip: 'db', kind: 'weight', range: [12, 18], sets: 4, start: 0.05, rest: 60, m: ['shoulders'], cue: 'Slight lean forward, lead with the elbows, stop at shoulder height. Slow on the way down.' },
  { id: 'front_raise', name: 'Front raise', equip: 'db', kind: 'weight', range: [10, 15], sets: 3, start: 0.05, rest: 60, m: ['shoulders'], cue: 'Raise to eye level with a soft elbow. No swinging.' },
  { id: 'oh_tri', name: 'Overhead triceps extension', equip: 'db', kind: 'weight', range: [10, 15], sets: 3, start: 0.12, rest: 60, one: true, m: ['triceps'], cue: 'One dumbbell in both hands behind your head. Elbows point up and stay still.' },
  { id: 'kickback', name: 'Triceps kickback', equip: 'db', kind: 'weight', range: [10, 15], sets: 3, start: 0.05, rest: 60, m: ['triceps'], cue: 'Hinge forward, upper arm glued to your side, straighten the elbow fully and squeeze.' },
  { id: 'diamond', name: 'Close-grip push-up', equip: 'body', kind: 'reps', range: [6, 20], sets: 3, startReps: 6, rest: 75, m: ['triceps', 'chest'], cue: 'Hands under your chest, elbows brushing your ribs.' },
  { id: 'bench_dip', name: 'Bench dip', equip: 'body', kind: 'reps', range: [8, 20], sets: 3, startReps: 8, rest: 60, m: ['triceps'], cue: 'Hands on a bench behind you. Lower until elbows hit 90 degrees, press up.' },

  // ---- pull
  { id: 'deadlift', name: 'Deadlift', equip: 'barbell', kind: 'weight', range: [5, 8], sets: 3, start: 0.75, rest: 150, m: ['back', 'legs', 'glutes'], key: true, cue: 'Bar over mid-foot, flat back, push the floor away. Stand tall, do not lean back.' },
  { id: 'bb_row', name: 'Barbell row', equip: 'barbell', kind: 'weight', range: [8, 12], sets: 3, start: 0.4, rest: 90, m: ['back', 'biceps'], cue: 'Hinge to 45 degrees, pull the bar to your belly button, lower under control.' },
  { id: 'db_row', name: 'One-arm dumbbell row', equip: 'db', kind: 'weight', range: [8, 12], sets: 4, start: 0.2, rest: 75, m: ['back', 'biceps'], key: true, cue: 'Hand and knee on a bench. Pull the elbow to your hip, pause, lower all the way.' },
  { id: 'pullup', name: 'Pull-up', equip: 'pullup', kind: 'reps', range: [3, 12], sets: 3, startReps: 3, rest: 120, m: ['back', 'biceps'], cue: 'Dead hang, pull your chest to the bar, lower all the way down.' },
  { id: 'rear_fly', name: 'Rear delt fly', equip: 'db', kind: 'weight', range: [12, 18], sets: 3, start: 0.04, rest: 60, m: ['shoulders', 'back'], cue: 'Hinge forward, arms wide like opening a book. Squeeze the shoulder blades.' },
  { id: 'shrug', name: 'Dumbbell shrug', equip: 'db', kind: 'weight', range: [10, 15], sets: 3, start: 0.25, rest: 60, m: ['back'], cue: 'Straight up toward your ears, hold one second, lower slowly. No rolling.' },
  { id: 'superman', name: 'Superman hold', equip: 'body', kind: 'time', range: [20, 60], sets: 3, startReps: 20, rest: 45, m: ['back', 'glutes'], cue: 'Face down, lift arms, chest and legs. Hold and breathe.' },
  { id: 'snow_angel', name: 'Reverse snow angel', equip: 'body', kind: 'reps', range: [8, 20], sets: 3, startReps: 8, rest: 45, m: ['back', 'shoulders'], cue: 'Face down, chest just off the floor. Sweep straight arms from overhead to your hips and back.' },
  { id: 'prone_y', name: 'Prone Y raise', equip: 'body', kind: 'reps', range: [8, 20], sets: 3, startReps: 8, rest: 45, m: ['shoulders', 'back'], cue: 'Face down, arms in a Y, thumbs up. Lift the arms, pause one second, lower.' },
  { id: 'curl', name: 'Dumbbell curl', equip: 'db', kind: 'weight', range: [8, 12], sets: 4, start: 0.09, rest: 60, m: ['biceps'], key: true, cue: 'Elbows pinned to your sides, palms up, full stretch at the bottom.' },
  { id: 'hammer', name: 'Hammer curl', equip: 'db', kind: 'weight', range: [10, 14], sets: 3, start: 0.09, rest: 60, m: ['biceps', 'forearms'], cue: 'Palms face each other the whole way. No swinging.' },
  { id: 'conc_curl', name: 'Concentration curl', equip: 'db', kind: 'weight', range: [10, 15], sets: 3, start: 0.07, rest: 60, m: ['biceps'], cue: 'Seated, elbow braced on your inner thigh. Squeeze hard at the top.' },

  // ---- legs
  { id: 'goblet', name: 'Goblet squat', equip: 'db', kind: 'weight', range: [8, 15], sets: 4, start: 0.2, rest: 90, one: true, m: ['legs', 'glutes', 'abs'], key: true, cue: 'Hold one dumbbell at your chest. Sit between your heels, chest up, drive up.' },
  { id: 'bw_squat', name: 'Bodyweight squat', equip: 'body', kind: 'reps', range: [15, 30], sets: 3, startReps: 15, rest: 60, m: ['legs', 'glutes'], cue: 'Hips back and down to parallel, knees track over toes.' },
  { id: 'db_rdl', name: 'Dumbbell Romanian deadlift', equip: 'db', kind: 'weight', range: [8, 12], sets: 3, start: 0.2, rest: 90, m: ['legs', 'glutes', 'back'], cue: 'Soft knees, push your hips back, dumbbells slide down your thighs. Feel the hamstrings.' },
  { id: 'split_squat', name: 'Split squat', equip: 'db', kind: 'weight', range: [8, 12], sets: 3, start: 0.1, rest: 75, m: ['legs', 'glutes'], cue: 'Rear foot on a bench or the floor. Drop straight down. Reps are per leg.' },
  { id: 'glute_bridge', name: 'Glute bridge', equip: 'body', kind: 'reps', range: [12, 25], sets: 3, startReps: 12, rest: 45, m: ['glutes', 'legs'], cue: 'On your back, heels close. Drive hips up, squeeze for a second.' },
  { id: 'calf', name: 'Standing calf raise', equip: 'db', kind: 'weight', range: [10, 20], sets: 4, start: 0.15, rest: 45, m: ['calves'], key: true, cue: 'Balls of your feet on a step. Deep stretch at the bottom, two-second squeeze at the top.' },
  { id: 'calf_1leg', name: 'Single-leg calf raise', equip: 'body', kind: 'reps', range: [8, 20], sets: 3, startReps: 8, rest: 45, m: ['calves'], cue: 'One foot on a step, hold something for balance. Full range. Reps are per leg.' },
  { id: 'calf_seated', name: 'Seated calf raise', equip: 'db', kind: 'weight', range: [12, 20], sets: 3, start: 0.2, rest: 45, m: ['calves'], cue: 'Seated, dumbbells on your knees, toes on a plate or step. Slow and full.' },
  { id: 'wall_sit', name: 'Wall sit', equip: 'body', kind: 'time', range: [30, 90], sets: 3, startReps: 30, rest: 60, m: ['legs'], cue: 'Back flat on the wall, thighs parallel to the floor. Hold.' },

  // ---- core
  { id: 'plank', name: 'Plank', equip: 'body', kind: 'time', range: [30, 120], sets: 3, startReps: 30, rest: 45, m: ['abs'], key: true, cue: 'Elbows under shoulders, squeeze glutes and abs. Do not let the hips sag.' },
  { id: 'side_plank', name: 'Side plank', equip: 'body', kind: 'time', range: [20, 60], sets: 2, startReps: 20, rest: 30, m: ['abs'], cue: 'Elbow under shoulder, hips high. Time is per side.' },
  { id: 'leg_raise', name: 'Lying leg raise', equip: 'body', kind: 'reps', range: [8, 20], sets: 3, startReps: 8, rest: 45, m: ['abs'], cue: 'Low back pressed into the floor. Lower your legs slowly, stop before your back arches.' },
  { id: 'crunch', name: 'Crunch', equip: 'body', kind: 'reps', range: [12, 30], sets: 3, startReps: 12, rest: 40, m: ['abs'], cue: 'Curl your ribs toward your hips. Short range, hard squeeze.' },
  { id: 'twist', name: 'Russian twist', equip: 'db', kind: 'weight', range: [16, 30], sets: 3, start: 0.07, rest: 45, one: true, m: ['abs'], cue: 'Lean back, feet light. Rotate the shoulders, not just the arms. Count both sides.' },
  { id: 'dead_bug', name: 'Dead bug', equip: 'body', kind: 'reps', range: [10, 20], sets: 3, startReps: 10, rest: 40, m: ['abs'], cue: 'Opposite arm and leg reach away, low back stays down. Count both sides.' },
  { id: 'climber', name: 'Mountain climber', equip: 'body', kind: 'time', range: [20, 60], sets: 3, startReps: 20, rest: 40, m: ['abs', 'cardio'], cue: 'Push-up position, drive knees to chest fast.' },

  // ---- cardio (targets: steady = minutes, intervals and bag = rounds)
  { id: 'row_steady', name: 'Row, steady', equip: 'rower', kind: 'cardio', mode: 'steady', range: [10, 30], startReps: 10, m: ['cardio', 'back', 'legs'], cue: 'A pace you could hold a conversation at. Legs, then body, then arms.' },
  { id: 'row_int', name: 'Row, intervals', equip: 'rower', kind: 'cardio', mode: 'rounds', work: 60, pause: 60, range: [6, 12], startReps: 6, m: ['cardio', 'back', 'legs'], cue: 'One minute hard, one minute easy. Hard means you could not talk.' },
  { id: 'bag', name: 'Heavy bag rounds', equip: 'bag', kind: 'cardio', mode: 'rounds', work: 180, pause: 60, range: [3, 8], startReps: 3, m: ['cardio', 'shoulders', 'abs'], cue: 'Three-minute rounds. Keep your hands up, move your feet, finish each round with a 20-second flurry.' },
  { id: 'burpee', name: 'Burpee rounds', equip: 'body', kind: 'cardio', mode: 'rounds', work: 30, pause: 30, range: [6, 12], startReps: 6, m: ['cardio'], cue: '30 seconds on, 30 seconds off. Steady pace beats a fast first round.' },
];

const BY_ID = Object.fromEntries(EX.map((e) => [e.id, e]));

/**
 * Sessions are lists of slots. Each slot lists exercises in order of preference; the builder takes the first one your
 * equipment allows. A slot marked rotate cycles through its options from session to session for variety.
 */
const SESSIONS = {
  push: { name: 'Push', sub: 'Chest, shoulders, triceps', slots: [
    { pick: ['bench', 'db_press', 'pushup'] }, { pick: ['db_ohp', 'pike_pushup'] }, { pick: ['lateral', 'pike_pushup'] },
    { pick: ['db_press', 'pushup'], skipIfUsed: true }, { pick: ['oh_tri', 'kickback', 'diamond', 'bench_dip'], rotate: true }, { pick: ['plank'] } ] },
  pull: { name: 'Pull', sub: 'Back and biceps', slots: [
    { pick: ['deadlift', 'db_rdl', 'superman'] }, { pick: ['pullup', 'bb_row', 'db_row', 'snow_angel'] }, { pick: ['db_row', 'bb_row'], skipIfUsed: true },
    { pick: ['rear_fly', 'prone_y', 'superman'] }, { pick: ['curl'] }, { pick: ['hammer', 'conc_curl'], rotate: true }, { pick: ['shrug'] } ] },
  legs: { name: 'Legs', sub: 'Legs, calves, abs', slots: [
    { pick: ['goblet', 'bw_squat'] }, { pick: ['db_rdl', 'glute_bridge'] }, { pick: ['split_squat', 'wall_sit'] },
    { pick: ['calf', 'calf_1leg'] }, { pick: ['calf_seated', 'calf_1leg'], skipIfUsed: true }, { pick: ['leg_raise', 'dead_bug'], rotate: true } ] },
  arms: { name: 'Arms and shoulders', sub: 'Shoulders, biceps, triceps', slots: [
    { pick: ['db_ohp', 'pike_pushup'] }, { pick: ['lateral'] }, { pick: ['curl'] }, { pick: ['oh_tri', 'diamond'] },
    { pick: ['hammer', 'conc_curl'], rotate: true }, { pick: ['kickback', 'bench_dip'], rotate: true }, { pick: ['rear_fly', 'front_raise'], rotate: true } ] },
  core: { name: 'Core', sub: 'Abs and lower back', slots: [
    { pick: ['plank'] }, { pick: ['leg_raise'] }, { pick: ['twist', 'crunch'] }, { pick: ['dead_bug'] }, { pick: ['side_plank'] }, { pick: ['superman'] } ] },
  cardio: { name: 'Cardio', sub: 'Rower or bag, then abs', slots: [
    { pick: ['row_steady', 'bag', 'row_int', 'burpee'], rotate: true }, { pick: ['plank'] }, { pick: ['crunch', 'climber'], rotate: true } ] },
  full: { name: 'Full body', sub: 'A bit of everything', slots: [
    { pick: ['bench', 'db_press', 'pushup'] }, { pick: ['db_row', 'bb_row', 'pullup', 'superman'] }, { pick: ['goblet', 'bw_squat'] },
    { pick: ['db_ohp', 'pike_pushup'] }, { pick: ['curl'] }, { pick: ['calf', 'calf_1leg'] }, { pick: ['plank'] } ] },
};

/** The order strength work rotates in when the app suggests what to do next. */
const ROTATION = ['push', 'pull', 'legs', 'cardio', 'arms'];

const MUSCLES = ['shoulders', 'chest', 'back', 'biceps', 'triceps', 'abs', 'legs', 'calves'];

module.exports = { EX, BY_ID, SESSIONS, ROTATION, MUSCLES };
