'use strict';
// Plain reference information shown on the Info screen. General information,
// not professional advice.

const WATER = [
  {
    id: 'store', title: 'How much to store',
    points: [
      'Plan on at least 1 gallon per person per day for drinking and basic cooking. Plan on 2 if it is hot, or for anyone nursing, sick or pregnant.',
      'Store water in clean, food-grade containers with tight lids. Keep it out of sunlight and away from fuel and chemicals.',
      'Commercially bottled water: use by the printed date. Water you fill yourself: replace it about every 6 to 12 months.',
      'Label each supply in Rally Point: Drinking (bottled or treated, safe to drink), Cooking (treat or boil before use), or Non-Potable (flushing, cleaning, laundry). Swimming pool water holds chlorine, stabilizer and other chemicals that boiling and ordinary filters do not remove, so keep it Non-Potable and never drink or cook with it.',
      'Water already in the house counts too: a water heater tank holds 30 to 50 gallons (let it cool, then drain from the bottom valve). Toilet tank water (not the bowl) is safe to treat and drink if no cleaner is in it.',
    ],
  },
  {
    id: 'clear', title: '1. Clear it first',
    points: [
      'Let cloudy water settle for several hours, then pour it slowly through a clean cloth or coffee filter.',
      'Cloudy water needs a stronger chemical dose, and boiling or filtering works better when it is clear.',
    ],
  },
  {
    id: 'boil', title: '2. Boiling (most reliable)',
    points: [
      'Bring it to a rolling boil for 1 minute. At elevations above 6,500 ft (2,000 m), boil for 3 minutes.',
      'Let it cool covered. Pour between two clean containers to improve the taste.',
      'Boiling kills germs. It does not remove chemicals, fuel or metals.',
    ],
  },
  {
    id: 'bleach', title: '3. Bleach (plain, unscented, no additives)',
    points: [
      'Clear water: 8 drops of 6% bleach per gallon. Cloudy or very cold water: 16 drops.',
      'If your bleach is 8.25%, use 6 drops per gallon (12 if cloudy or cold).',
      'Stir, then wait 30 minutes. It should smell faintly of chlorine. If it does not, repeat the dose and wait 15 more minutes.',
      'Use bleach labeled for sanitizing or disinfecting with only sodium hypochlorite in it. No scents, no thickeners, no color-safe formulas. Bleach loses strength, so replace it yearly.',
    ],
    calc: true,
  },
  {
    id: 'filter', title: '4. Filters and tablets',
    points: [
      'Pick a filter rated for bacteria and protozoa (0.2 micron or smaller). Most pump and squeeze filters do not remove viruses. If viruses are a concern (flood water, sewage, areas with poor sanitation), also boil or use chemical treatment.',
      'Chlorine dioxide tablets treat viruses, bacteria and most protozoa. Follow the package time exactly: it is longer (up to 4 hours) for Cryptosporidium.',
      'Iodine tablets are a last resort and are not for pregnant women, people with thyroid problems, or long-term use.',
      'Filter cartridges wear out. Check the rated gallons on the package.',
    ],
  },
  {
    id: 'sodis', title: '5. Sunlight (only if nothing else works)',
    points: [
      'Fill clear plastic (PET) bottles with clear water, lay them in full sun for 6 hours (2 days if cloudy), then drink.',
      'This is slow and only works on clear water in small amounts.',
    ],
  },
  {
    id: 'avoid', title: 'Do not drink it if',
    points: [
      'It smells of fuel, chemicals or sewage, or has an oily sheen. Boiling and bleach will not fix that.',
      'It came from a flooded area that could hold chemicals or sewage, unless officials say it is safe once treated.',
    ],
  },
];

// US frequencies. Check your own rules before transmitting.
const RADIO = [
  {
    id: 'frs', title: 'FRS / GMRS handhelds (the blister-pack radios)',
    note: 'FRS needs no license. GMRS (higher power, repeaters) needs a license that covers your family, with no exam. Channels 1-7 and 15-22 are shared FRS/GMRS. Channels 8-14 are FRS only, low power.',
    cols: ['Channel', 'MHz'],
    rows: [
      ['1', '462.5625'], ['2', '462.5875'], ['3', '462.6125'], ['4', '462.6375'], ['5', '462.6625'], ['6', '462.6875'], ['7', '462.7125'],
      ['8', '467.5625'], ['9', '467.5875'], ['10', '467.6125'], ['11', '467.6375'], ['12', '467.6625'], ['13', '467.6875'], ['14', '467.7125'],
      ['15', '462.5500'], ['16', '462.5750'], ['17', '462.6000'], ['18', '462.6250'], ['19', '462.6500'], ['20', '462.6750'], ['21', '462.7000'], ['22', '462.7250'],
    ],
  },
  {
    id: 'ham', title: 'Amateur (ham) calling frequencies',
    note: 'Needs an amateur license (an exam). These are the common simplex calling channels for FM handhelds.',
    cols: ['Band', 'MHz', 'Use'],
    rows: [
      ['2 meters', '146.520', 'National simplex calling channel'],
      ['70 cm', '446.000', 'National simplex calling channel'],
      ['6 meters', '52.525', 'National FM simplex calling channel'],
    ],
  },
  {
    id: 'murs', title: 'MURS (no license)',
    note: 'Five channels, 2 watts. Often used with simple handhelds and gate or yard sensors.',
    cols: ['Channel', 'MHz'],
    rows: [['1', '151.820'], ['2', '151.880'], ['3', '151.940'], ['4 (blue dot)', '154.570'], ['5 (green dot)', '154.600']],
  },
  {
    id: 'cb', title: 'CB (no license)',
    note: 'Roughly 4 watts. Good for talking to nearby vehicles.',
    cols: ['Channel', 'MHz', 'Use'],
    rows: [['9', '27.065', 'Emergency'], ['19', '27.185', 'Highway and truckers']],
  },
  {
    id: 'wx', title: 'NOAA Weather Radio (listen only)',
    note: 'Most weather radios scan all seven. Pick the one your area broadcasts.',
    cols: ['Channel', 'MHz'],
    rows: [['1', '162.400'], ['2', '162.425'], ['3', '162.450'], ['4', '162.475'], ['5', '162.500'], ['6', '162.525'], ['7', '162.550']],
  },
  {
    id: 'marine', title: 'Marine VHF',
    note: 'For boats and water. Channel 16 is monitored for distress calls.',
    cols: ['Channel', 'MHz', 'Use'],
    rows: [['16', '156.800', 'Distress, safety and calling']],
  },
  {
    id: 'tips', title: 'Tips',
    list: [
      'Agree on a channel and a check-in time ahead of time so people can turn radios off between calls and save the battery.',
      'Handhelds reach about 1 to 2 miles in trees and a few miles over open ground. Height helps more than power.',
      'Write the channels down on paper too, and keep spare batteries.',
      'Meshtastic (LoRa) works in the 902-928 MHz band in the US, on the default channel unless you set your own, and needs no license.',
    ],
  },
];

module.exports = { WATER, RADIO };
