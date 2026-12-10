// Onboard dining and duty free. The menu follows the time of day at departure and the length of the flight (a
// drink and a snack on a short hop, a full meal service on a long flight, breakfast before landing on an overnight
// one), and its dishes come from the cuisine of the destination, with one choice from home.

const D = (name, desc, allergens = [], veg = false) => ({ name, desc, allergens, veg });

// cuisine by the ICAO prefix of the airport
const REGIONS = [
  ['uk', /^EG/], ['ie', /^EI/], ['fr', /^LF/], ['de', /^(ED|ET|LO|LS)/], ['es', /^(LE|LP|GC)/], ['it', /^LI/], ['gr', /^(LG|LC)/], ['tr', /^LT/],
  ['nordic', /^(EK|EN|ES|EF|BI|EE|EV|EY)/], ['me', /^(OM|OT|OB|OK|OE|OJ|OL|LL|OI|OR)/], ['in', /^(VI|VA|VO|VE|VC|VN|VG|OP)/], ['jp', /^(RJ|RO)/],
  ['cn', /^(Z|VH|RC|VM)/], ['kr', /^RK/], ['sea', /^(WS|WM|VT|VV|RP|WI|WA|VD|VL|VY)/], ['us', /^(K|P)/], ['ca', /^C/], ['mx', /^(MM|M|T)/],
  ['sa', /^S/], ['af', /^(F|D|H|G)/], ['au', /^(Y|NZ|NF)/], ['ee', /^(EP|LK|LZ|LH|LR|LB|LY|LD|LJ|LQ|LW|LA|UK|UM|UU|UL)/],
];
export const regionOf = icao => (REGIONS.find(([, re]) => re.test(String(icao || '').toUpperCase())) || ['intl'])[0];

const MAINS = {
  uk: [D('Chicken and leek pie', 'Shortcrust pastry, buttered greens and gravy', ['Gluten', 'Milk', 'Celery']), D('Fish pie', 'Haddock and salmon under cheddar mash', ['Fish', 'Milk']), D('Roast beef', 'Yorkshire pudding, roast potatoes and red wine gravy', ['Gluten', 'Eggs', 'Milk', 'Sulphites'])],
  ie: [D('Irish lamb stew', 'Slow-cooked lamb with root vegetables', ['Celery']), D('Salmon with colcannon', 'Mash with cabbage and spring onion', ['Fish', 'Milk'])],
  fr: [D('Duck breast with figs', 'Butternut squash purée', ['Milk', 'Nuts']), D('Coq au vin', 'Chicken braised in red wine with mushrooms and lardons', ['Sulphites', 'Celery']), D('Lobster with sauce américaine', 'Saffron rice', ['Crustaceans', 'Milk', 'Celery'])],
  de: [D('Chicken schnitzel', 'Potato salad and lemon', ['Gluten', 'Eggs']), D('Beef goulash', 'Spätzle and sour cream', ['Gluten', 'Eggs', 'Milk']), D('Käsespätzle', 'Egg noodles with mountain cheese and crispy onions', ['Gluten', 'Eggs', 'Milk'], true)],
  es: [D('Chicken paella', 'Saffron rice with peppers and peas', ['Celery']), D('Seafood paella', 'Prawns, mussels and squid', ['Crustaceans', 'Molluscs']), D('Spanish omelette', 'Potato and onion tortilla with pan con tomate', ['Eggs', 'Gluten'], true)],
  it: [D('Lasagne al forno', 'Beef ragù, béchamel and parmesan', ['Gluten', 'Eggs', 'Milk', 'Celery']), D('Mushroom risotto', 'Porcini, parmesan and thyme', ['Milk'], true), D('Chicken cacciatore', 'Tomato, olives and polenta', ['Sulphites'])],
  gr: [D('Moussaka', 'Aubergine, spiced lamb and béchamel', ['Gluten', 'Milk', 'Eggs']), D('Chicken souvlaki', 'Lemon potatoes and tzatziki', ['Milk']), D('Spanakopita', 'Spinach and feta pie with salad', ['Gluten', 'Milk', 'Eggs'], true)],
  tr: [D('Chicken şiş', 'Grilled skewers with bulgur pilaf', ['Gluten']), D('Su böreği', 'Layered pastry with white cheese and parsley', ['Gluten', 'Milk', 'Eggs'], true), D('İskender kebab', 'Lamb with yoghurt and tomato butter on pide', ['Gluten', 'Milk'])],
  nordic: [D('Swedish meatballs', 'Creamy gravy, mash and lingonberries', ['Gluten', 'Milk', 'Eggs']), D('Baked salmon', 'Dill potatoes and mustard sauce', ['Fish', 'Mustard', 'Milk'])],
  me: [D('Chicken machboos', 'Spiced rice with dried lime', []), D('Lamb ouzi', 'Slow-cooked lamb on fragrant rice with nuts', ['Nuts']), D('Falafel mezze', 'Hummus, tabbouleh and flatbread', ['Gluten', 'Sesame'], true)],
  in: [D('Butter chicken', 'Basmati rice and naan', ['Milk', 'Gluten', 'Nuts']), D('Paneer tikka masala', 'Jeera rice and dal', ['Milk'], true), D('Lamb rogan josh', 'Pilau rice and raita', ['Milk'])],
  jp: [D('Chicken teriyaki', 'Steamed rice, pickles and miso soup', ['Soya', 'Gluten', 'Sesame']), D('Salmon with soba', 'Cold buckwheat noodles and dashi', ['Fish', 'Soya', 'Gluten']), D('Vegetable katsu curry', 'Panko vegetables with rice', ['Gluten', 'Soya'], true)],
  cn: [D('Kung pao chicken', 'Peanuts, chilli and jasmine rice', ['Peanuts', 'Soya', 'Gluten']), D('Beef with black bean sauce', 'Egg fried rice', ['Soya', 'Eggs', 'Gluten']), D('Mapo tofu', 'Sichuan pepper and steamed rice', ['Soya'], true)],
  kr: [D('Bibimbap', 'Rice with beef, vegetables and gochujang', ['Soya', 'Sesame', 'Eggs']), D('Bulgogi', 'Marinated beef with rice and kimchi', ['Soya', 'Sesame'])],
  sea: [D('Thai green curry', 'Chicken with jasmine rice', ['Fish']), D('Nasi lemak', 'Coconut rice, sambal, egg and peanuts', ['Peanuts', 'Eggs', 'Fish']), D('Pad thai', 'Rice noodles, tofu and peanuts', ['Peanuts', 'Soya', 'Eggs'], true)],
  us: [D('Grilled steak', 'Mashed potatoes and green beans', ['Milk']), D('Mac and cheese', 'Three cheeses and herb crumb', ['Gluten', 'Milk'], true), D('Southern fried chicken', 'Slaw and cornbread', ['Gluten', 'Eggs', 'Milk'])],
  ca: [D('Maple-glazed salmon', 'Wild rice and green beans', ['Fish']), D('Tourtière', 'Spiced meat pie with relish', ['Gluten', 'Milk'])],
  mx: [D('Chicken enchiladas', 'Mole sauce, rice and beans', ['Gluten', 'Milk', 'Sesame']), D('Mexican rice', 'Tomatoes and chillies with black beans', [], true)],
  sa: [D('Beef with chimichurri', 'Roast potatoes', []), D('Moqueca', 'Brazilian fish stew with coconut and rice', ['Fish'])],
  af: [D('Chicken tagine', 'Preserved lemon, olives and couscous', ['Gluten']), D('Jollof rice', 'With grilled chicken and plantain', []), D('Vegetable bobotie', 'Spiced lentils with yellow rice', ['Eggs', 'Milk'], true)],
  au: [D('Barramundi', 'Lemon myrtle, potatoes and greens', ['Fish', 'Milk']), D('Lamb with rosemary', 'Roast vegetables', [])],
  ee: [D('Chicken paprikash', 'Dumplings and sour cream', ['Gluten', 'Milk', 'Eggs']), D('Pierogi', 'Potato and cheese dumplings with onions', ['Gluten', 'Milk', 'Eggs'], true)],
  intl: [D('Chicken in a creamy herb sauce', 'Rice and seasonal vegetables', ['Milk']), D('Beef stew', 'Mash and greens', ['Celery', 'Sulphites']), D('Vegetable lasagne', 'Tomato and basil', ['Gluten', 'Milk', 'Eggs'], true)],
};
const BREAKFAST = {
  uk: [D('Full English', 'Sausage, bacon, egg, beans, tomato and hash brown', ['Gluten', 'Eggs', 'Sulphites']), D('Bacon roll', 'In a soft white roll', ['Gluten'])],
  fr: [D('Viennoiserie', 'Croissant and pain au chocolat with butter and jam', ['Gluten', 'Milk', 'Eggs'], true), D('Omelette with chives', 'Potato gratin and tomato', ['Eggs', 'Milk'], true)],
  de: [D('Bavarian breakfast', 'Pretzel, cheese, ham and soft-boiled egg', ['Gluten', 'Milk', 'Eggs'])],
  tr: [D('Turkish breakfast', 'Simit, white cheese, olives, tomato and menemen', ['Gluten', 'Milk', 'Eggs', 'Sesame'], true)],
  jp: [D('Japanese breakfast', 'Grilled salmon, rice, tamagoyaki and miso soup', ['Fish', 'Eggs', 'Soya'])],
  in: [D('Masala dosa', 'Potato filling, sambar and coconut chutney', [], true)],
  us: [D('Buttermilk pancakes', 'Maple syrup and berries', ['Gluten', 'Milk', 'Eggs'], true), D('Scrambled eggs', 'Turkey bacon and hash browns', ['Eggs', 'Milk'])],
  intl: [D('Scrambled eggs', 'Chicken sausage, mushrooms and potatoes', ['Eggs', 'Milk']), D('Bircher muesli', 'Apple, yoghurt and berries', ['Milk', 'Nuts', 'Gluten'], true)],
};
const STARTERS = [D('Seasonal salad', 'Mixed leaves, cherry tomatoes and balsamic', ['Mustard'], true), D('Smoked salmon', 'Cream cheese and capers', ['Fish', 'Milk']), D('Mezze plate', 'Hummus, olives and flatbread', ['Gluten', 'Sesame'], true), D('Prawn cocktail', 'Marie Rose sauce', ['Crustaceans', 'Eggs'])];
const DESSERTS = [D('Chocolate fondant', 'With vanilla cream', ['Gluten', 'Milk', 'Eggs'], true), D('Strawberry soup', 'Tuile and vanilla ice cream', ['Gluten', 'Milk', 'Eggs'], true), D('Fresh fruit', 'Seasonal selection', [], true), D('Cheese selection', 'Blue, brie and comté with crackers', ['Milk', 'Gluten'], true), D('Baklava', 'Pistachio and honey', ['Gluten', 'Nuts', 'Milk'], true)];
const SNACKS = [D('Savoury snack', 'Pretzels or crisps', ['Gluten'], true), D('Sweet treat', 'Shortbread or chocolate', ['Gluten', 'Milk'], true), D('Cheese and pickle sandwich', 'On malted bread', ['Gluten', 'Milk', 'Mustard'], true)];
export const DRINKS = [
  ['Hot drinks', ['Coffee', 'Espresso', 'Cappuccino', 'Tea', 'Green tea', 'Hot chocolate']],
  ['Soft drinks', ['Still water', 'Sparkling water', 'Orange juice', 'Apple juice', 'Cola', 'Lemonade', 'Ginger ale', 'Tomato juice']],
  ['Bar', ['Sparkling wine', 'Red wine', 'White wine', 'Lager', 'Gin and tonic', 'Whisky']],
];

const pick = (arr, seed, k) => { const out = [], a = [...arr]; let s = seed; while (out.length < Math.min(k, a.length)) { s = (s * 9301 + 49297) % 233280; out.push(a.splice(Math.floor(s / 233280 * a.length), 1)[0]); } return out; };
const hash = str => [...String(str)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);

// period from the local hour
export const mealOf = h => (h >= 5 && h < 10.5 ? 'Breakfast' : h < 14.5 ? 'Lunch' : h < 17 ? 'Afternoon tea' : h < 22 ? 'Dinner' : 'Late supper');

// The services of this flight: [{ title, when, dishes, choose }]
export function menuFor({ dep, arr, blockMin, depLocalHour, flightNo }) {
  const r = regionOf(arr), home = regionOf(dep), seed = hash((flightNo || '') + dep + arr);
  const meal = mealOf(depLocalHour);
  const mains = [...pick(MAINS[r] || MAINS.intl, seed, 2), ...(home !== r ? pick(MAINS[home] || MAINS.intl, seed + 3, 1) : pick(MAINS.intl, seed + 5, 1))];
  const brk = [...(BREAKFAST[r] || []), ...BREAKFAST.intl].slice(0, 2);
  const out = [];
  if (blockMin < 75) out.push({ title: 'Drinks and a snack', when: 'After take-off', dishes: pick(SNACKS, seed, 2), choose: 1 });
  else if (blockMin < 180) {
    if (meal === 'Breakfast') out.push({ title: 'Breakfast', when: 'After take-off', dishes: brk, choose: 1 });
    else out.push({ title: meal === 'Afternoon tea' ? 'Afternoon tea' : 'Light ' + meal.toLowerCase(), when: 'After take-off', dishes: mains.slice(0, 2), choose: 1 });
    out.push({ title: 'Something sweet', when: 'With your meal', dishes: pick(DESSERTS, seed, 1), choose: 0 });
  } else {
    out.push({ title: 'To start', when: 'After take-off', dishes: pick(STARTERS, seed, 1), choose: 0 });
    out.push({ title: meal === 'Breakfast' ? 'Brunch' : meal, when: 'Main course', dishes: meal === 'Breakfast' ? [...brk, mains[0]] : mains, choose: 1 });
    out.push({ title: 'Dessert', when: 'To finish', dishes: pick(DESSERTS, seed + 1, 2), choose: 1 });
    if (blockMin > 420) out.push({ title: 'Before landing', when: 'About 90 minutes before arrival', dishes: [...brk.slice(0, 1), pick(SNACKS, seed, 1)[0]], choose: 1 });
  }
  return { meal, region: r, services: out };
}

// Duty free: no brands, the airline's own range
export const DUTY_FREE = [
  ['Fragrance', 'Eau de parfum, 100 ml', 79, 'For her, fresh and floral'], ['Fragrance', 'Eau de toilette, 100 ml', 65, 'For him, cedar and citrus'],
  ['Skin care', 'Hydrating travel set', 45, 'Face mist, serum and lip balm'], ['Watches', 'Pilot chronograph', 249, 'Steel case, 42 mm, leather strap'],
  ['Accessories', 'Polarised aviator sunglasses', 89, 'With a hard case'], ['Accessories', 'Silk scarf', 59, 'In the airline\'s colours'],
  ['Travel', 'Noise-cancelling headphones', 149, 'Wireless, 30 hours battery'], ['Travel', 'Memory-foam neck pillow', 25, 'With eye mask and ear plugs'],
  ['Kids', 'Aircraft model, 1:200', 39, 'Die-cast, in this airline\'s livery'], ['Kids', 'Plush pilot bear', 19, 'With wings badge'],
  ['Food', 'Chocolate selection, 400 g', 22, 'Pralines and truffles'], ['Food', 'Local treats from your destination', 18, 'A taste of where you are going'],
];
export const currencyFor = icao => { const p = String(icao || '').toUpperCase(); return /^EG/.test(p) ? '£' : /^(K|P|C)/.test(p) ? '$' : /^(LT)/.test(p) ? '€' : /^(OM)/.test(p) ? 'AED ' : /^(E|L)/.test(p) ? '€' : '$'; };
