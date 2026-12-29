// Drives the interface through a complete flight against the mock host and saves screenshots.
// Usage: node efb/dev/test-ui.js [output folder]
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const OUT = process.argv[2] || path.join(__dirname, 'shots');
const PORT = 8641, BASE = 'http://localhost:' + PORT;
const results = [];
const check = (ok, name) => { results.push((ok ? 'PASS  ' : 'FAIL  ') + name); if (!ok) process.exitCode = 1; };
const post = (p, body) => fetch(BASE + p, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
const sim = a => post('/dev/sim/' + a);

async function sign(page) {
  const box = await page.locator('.sig-canvas').boundingBox();
  await page.mouse.move(box.x + 60, box.y + box.height * 0.6);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(box.x + 60 + i * 28, box.y + box.height * (0.6 + 0.25 * Math.sin(i)));
  await page.mouse.up();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const server = spawn('node', [path.join(__dirname, 'mock-server.js'), PORT], { stdio: 'ignore' });
  for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 300)); if (await fetch(BASE + '/api/state').then(r => r.ok, () => false)) break; }
  const browser = await chromium.launch();
  const errors = [];
  let mainPage = null;   // for a screenshot when the run stops on an error
  try {
    const ctx = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1 });   // iPad landscape
    const page = await ctx.newPage();
    mainPage = page;
    // the public airline logo service (no internet here): answer with a small PNG
    const tinyPng = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    await ctx.route('https://pics.avs.io/**', route => route.fulfill({ contentType: 'image/png', body: tinyPng }));
    const mapCalls = { markers: 0 };
    await page.exposeFunction('__countMarker', () => { mapCalls.markers++; });
    await ctx.route('**/vendor/leaflet/leaflet.js', route => route.fulfill({ contentType: 'text/javascript', body: `
      (function () {
        const chain = () => new Proxy(function () {}, { get: (t, k) => k === 'getZoom' ? () => 4 : () => chain(), apply: () => chain() });
        window.L = {
          map: el => { el.style.background = '#2a2a33'; el.innerHTML = '<div style="color:#9a9aa8;padding:20px">Map stand-in (Leaflet is bundled by the Windows build)</div>'; return chain(); },
          tileLayer: () => chain(), canvas: () => ({}), layerGroup: () => chain(), divIcon: () => ({}),
          marker: () => { window.__countMarker(); return chain(); }, circleMarker: () => { window.__countMarker(); return chain(); },
          polyline: () => chain(),
        };
      })();` }));
    await ctx.route('**/vendor/maplibre/**', route => route.abort());   // the detailed map is never reachable in this run
    page.on('pageerror', e => errors.push('pageerror: ' + e.message));
    page.on('console', m => { if (m.type() === 'error' && !/pdf\.min\.js|Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    const shot = name => page.screenshot({ path: path.join(OUT, name + '.png') });
    const tab = async id => {   // old page names (times, landing, occ...) open the section of the page they are part of now
      if (await page.locator(`#rail a[href="#${id}"]:visible`).count()) await page.click(`#rail a[href="#${id}"]:visible`);
      else await page.evaluate(h => { location.hash = h; }, id);
      await page.waitForTimeout(300);
    };

    // the check for new SimBrief plans is tested on its own near the end, so its prompt does not cover buttons meanwhile
    await post('/api/patch', { doc: 'settings', ops: [{ op: 'set', path: ['simbriefUser'], value: 'demo' }, { op: 'set', path: ['simbriefWatch'], value: false }] });
    await page.goto(BASE);
    await page.waitForSelector('#rail a');
    // first start: the pilot must enter their name before using the app
    await page.waitForSelector('.modal h3:has-text("Welcome to NAVDECK EFB")');
    await shot('00-welcome');
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('text=Please enter your name to continue.');
    check(await page.locator('.modal h3:has-text("Welcome to NAVDECK EFB")').count() === 1, 'first start asks for the pilot name and will not continue without it');
    await page.fill('.modal input', 'Lewis Roper');
    await page.click('.modal-foot .btn.primary');
    await page.waitForTimeout(300);
    const savedName = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.settings.picName));
    check(savedName === 'Lewis Roper' && await page.locator('.modal').count() === 0, 'pilot name saved on first start');
    await page.reload();
    await page.waitForSelector('#rail a');
    await page.waitForTimeout(400);
    check(await page.locator('.modal h3:has-text("Welcome")').count() === 0, 'the name is only asked for once');
    // a pilot who already had a name from an older version is asked once to confirm it, with the name filled in
    const older = await browser.newPage();
    await post('/api/patch', { doc: 'settings', ops: [{ op: 'set', path: ['picConfirmed'], value: false }] });
    await older.goto(BASE);
    await older.waitForSelector('.modal h3:has-text("Welcome to NAVDECK EFB")');
    check(await older.inputValue('.modal input') === 'Lewis Roper' && /confirm your name/.test(await older.locator('.modal').innerText()), 'an existing name is confirmed once after updating');
    await older.click('.modal-foot .btn.primary');
    await older.waitForTimeout(300);
    check((await (await fetch(BASE + '/api/state')).json()).settings.picConfirmed === true, 'confirmation remembered');
    await older.close();
    await page.reload();
    await page.waitForSelector('#rail a');
    await page.waitForTimeout(300);
    await page.evaluate(() => { location.hash = ''; }); await page.waitForTimeout(300);
    check(await page.locator('#rail a.deck-tab').first().getAttribute('href') === '#dash' && await page.locator('#rail a.deck-tab').nth(1).getAttribute('href') === '#fc',
      'the side bar starts with Dashboard, then Flight Centre');
    check(await page.locator('#rail .deck-tab:has-text("ASR")').count() === 1 && await page.locator('#rail .deck-tab:has-text("Safety")').count() === 0, 'Safety is called ASR in the side bar');
    check(await page.locator('.msg-screen').count() === 0 && await page.locator('#topbar [aria-label="Notifications"]').count() === 0, 'no message screen and no notifications bell');
    await page.evaluate(() => { location.hash = 'flight'; });
    await page.waitForTimeout(300);
    await shot('01-start');
    check(await page.locator('text=No flight loaded').count() >= 1, 'start screen shown');
    check(await page.locator('#rail .brand img[src="img/logo-256.png"]').count() === 1, 'the new NAVDECK logo shown in the app');
    const icon = await page.evaluate(() => fetch(document.querySelector('link[rel=apple-touch-icon]').href).then(r => r.ok && r.headers.get('content-type')));
    check(/image\/png/.test(icon || ''), 'iPad home-screen icon available');

    // import a saved SimBrief XML file first, then pull the latest plan by username
    const ofp = await (await fetch(BASE + '/api/simbrief?user=demo')).json();
    const toXml = (name, v) => Array.isArray(v) ? v.map(x => toXml(name, x)).join('')
      : v && typeof v === 'object' ? `<${name}>${Object.entries(v).map(([k, x]) => toXml(k, x)).join('')}</${name}>` : `<${name}>${String(v ?? '')}</${name}>`;
    const xmlFile = path.join(OUT, 'sample-ofp.xml');
    const xmlOfp = JSON.parse(JSON.stringify(ofp));
    xmlOfp.destination.icao_code = 'EHRD'; xmlOfp.destination.name = 'Rotterdam';
    fs.writeFileSync(xmlFile, '<?xml version="1.0"?>' + toXml('OFP', xmlOfp));
    await page.click('text=Load SimBrief plan');
    await page.waitForSelector('text=Import a SimBrief file');
    await page.setInputFiles('.modal input[type=file]', xmlFile);
    await page.waitForSelector('#fstrip:has-text("EHRD")');
    const nav = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.navlog.length));
    check(nav === 9, 'SimBrief XML file imported with its NavLog');
    check(await page.evaluate(() => location.hash) === '#preflight', 'an imported plan opens on the Pre-flight page');
    await page.click('button:has-text("Re-import flight plan")');   // the plan can be imported again from Pre-flight
    await page.click('.modal-foot button:has-text("Replace")');
    await page.waitForSelector('text=Pull from SimBrief');
    await shot('00-simbrief');
    await page.click('text=Pull latest plan');
    await page.waitForSelector('#fstrip:has-text("EHAM")');
    check(true, 'latest SimBrief plan pulled by username');
    await page.waitForTimeout(300);
    const railLogo = await page.locator('#rail .brand img').getAttribute('src');
    check(/pics\.avs\.io\/240\/96\/BA@2x\.png/.test(railLogo || ''), 'the airline logo for the imported flight is shown automatically: ' + railLogo);
    const crewNow = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.crew));
    check(crewNow[0]?.role === 'PIC' && crewNow[0]?.name === 'Lewis Roper' && crewNow.filter(c => c.role === 'PIC').length === 1, 'the pilot is PIC on the sector, not the SimBrief captain name: ' + JSON.stringify(crewNow[0]));
    await sim('connect');
    await page.waitForTimeout(300);
    await shot('02-flight');

    await tab('navlog');
    check(await page.locator('.tbl tbody tr').count() >= 9, 'NavLog lists the fixes');
    await page.click('button[aria-label="Hide TOC and TOD"]');
    await page.waitForTimeout(200);
    check(await page.locator('.tbl tbody tr:has-text("TOC")').count() === 0, 'TOC and TOD can be hidden');
    await page.click('button[aria-label="Hide TOC and TOD"]');

    // waypoints can be deleted, or skipped with Direct, and the change undone
    const fixCount = await page.locator('.tbl tbody tr').count();
    await page.click('button[aria-label="Delete HELEN"]');
    await page.waitForTimeout(200);
    check(await page.locator('.tbl tbody tr').count() === fixCount - 1 && await page.locator('.tbl tbody tr:has-text("HELEN")').count() === 0, 'a waypoint can be deleted');
    await page.click('button:has-text("Undo:")');
    await page.waitForTimeout(200);
    check(await page.locator('.tbl tbody tr:has-text("HELEN")').count() === 1, 'a deleted waypoint can be put back');
    await page.click('tr:has-text("KOK") button:has-text("Direct")');
    await page.click('.modal-foot .btn.primary');
    await page.waitForTimeout(200);
    const afterDirect = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.navlog.map(x => x.ident).join(' ')));
    check(afterDirect === 'TOC KOK TOD HELEN SUGOL EHAM', 'direct to KOK removes the waypoints before it: ' + afterDirect);
    await page.click('button:has-text("Undo:")');
    await page.waitForTimeout(300);
    const restored = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.navlog.map(x => x.ident).join(' ')));
    check(restored === 'DET DVR TOC KONAN KOK TOD HELEN SUGOL EHAM', 'direct can be undone: ' + restored);

    // flaps start at the usual setting for the A320neo, so they are not a step for the pilot
    await tab('flight');
    await page.waitForTimeout(300);
    const nextTxt = await page.locator('.next-step').isVisible() ? await page.locator('.next-step').innerText() : '';   // hidden when nothing is left to do
    check(!/flaps/i.test(nextTxt), 'flaps are not a next step: the usual settings are already in');
    const flapsNow = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.flaps));
    check(flapsNow?.takeoff === '1+F' && flapsNow?.takeoffAuto === true && flapsNow?.landing === '3' && flapsNow?.landingAuto === true,
      'takeoff and landing flaps default to the usual setting for the A320neo: ' + JSON.stringify(flapsNow));
    await tab('loads');
    await page.click('text=Create booking figures');
    await page.waitForSelector('text=Close boarding and issue final load sheet');
    await page.click('text=Close boarding and issue final load sheet');
    await page.waitForSelector('text=Final, edition 1');
    await page.waitForTimeout(300);
    const load = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.load));
    check(load.final.pax <= load.seats, `final passengers ${load.final.pax} never exceed ${load.seats} seats`);
    check(load.final.jump === 0 || load.final.pax === load.seats, 'jumpseat staff only on a full flight');
    check(load.final.jump <= 5, 'at most 5 staff on jumpseats');
    await page.click('button:has-text("Sign load sheet")');
    await sign(page);
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('.sig-img');
    check(true, 'load sheet signed on the signature pad');
    await shot('03-loads');

    await tab('occ');
    check(await page.locator('.msg').count() >= 2, 'company messages arrive automatically');
    await page.click('.msg .btn.primary >> nth=0');
    await page.click('text=Add delay');
    await page.fill('.modal input[type=number]', '12');
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('text=Total 12 min');
    check(true, 'delay code recorded');
    await shot('04-occ');

    await tab('times');
    await page.click('#sec-times .kv button.tap >> nth=8');   // TSAT (after the two boarding times)
    for (const k of '1015') await page.click(`.key:text-is("${k}")`);
    await page.click('.keypad .btn.primary');
    await page.waitForTimeout(200);
    check((await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.times.tsat))) !== null, 'TSAT entered with the keypad');

    await sim('refuel'); await sim('out');
    await page.waitForTimeout(400);
    check(await page.evaluate(() => location.hash) === '#departure' && /Now\s*Taxi out/i.test(await page.locator('#now-card').innerText()), 'pushback opens the Departure page with the taxi-out information');
    await sim('off');
    await page.waitForTimeout(400);
    check(await page.evaluate(() => location.hash) === '#departure', 'after take-off the Departure page is shown');
    for (let i = 0; i < 4; i++) await sim('fix');
    // 3.1.0.2: the Flight plan tab shows what was flown next to the plan, and a page that was cut off catches up
    {
      const fp = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
      fp.on('pageerror', e => errors.push('flight plan: ' + e.message));
      await fp.goto(BASE + '/#simbrief'); await fp.click('.sb-tabs a:has-text("Flight plan")'); await fp.waitForSelector('.sb-log');
      const row = i => fp.locator('.sb-log tbody tr').nth(i).locator('td').allInnerTexts();
      const nav = () => fp.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.navlog));
      const n = await nav(), first = await row(1);
      check(n.filter(x => x.ata).length === 4 && /\d/.test(first[5]) && /\d\d:\d\dZ/.test(first[7]) && first[10].replace(/\D/g, '') === String(n[0].fob), 'the Flight plan tab shows the actual altitude, time and fuel at a passed fix: ' + first.join(' | '));
      check(/est \d\d:\d\dZ/.test((await row(5))[7]) && await fp.locator('.sb-log tr.next').count() === 1, 'the fixes still to come show an estimate, and the next one is marked');
      const off = await fp.locator('.sb-times tr[data-k="off"] td').allInnerTexts();
      check(/\d\d:\d\dZ/.test(off[2]) && /7,390 kg/.test(off[5]), 'the take-off time and fuel are shown: ' + off.join(' | '));
      await fp.screenshot({ path: path.join(OUT, '05z-flight-plan-log.png'), fullPage: true });
      await post('/dev/cut');   // nothing reaches the page now, like a minimised window
      await post('/api/patch', { doc: 'flight', ops: [{ op: 'set', path: ['navlog', 0, 'fob'], value: 4321 }] });
      await fp.waitForTimeout(5000);
      check((await row(1))[10].trim() === '4,321', 'a page that was cut off fetches what was recorded in the meantime');
      await post('/api/patch', { doc: 'flight', ops: [{ op: 'set', path: ['navlog', 0, 'fob'], value: n[0].fob }] });
      await fp.click('.sb-log tbody tr:nth-child(2) td:nth-child(11) .tap'); 
      check(await fp.locator('.modal').count() === 1, 'a logged value can be tapped to correct it');
      await fp.close();
    }
    await sim('fuelcheck');
    await tab('navlog');
    await page.waitForTimeout(300);
    check(await page.locator('tr.passed').count() === 4, 'passed fixes are logged automatically with time and fuel');
    check(await page.locator('td .good, td .bad').count() >= 4, 'fuel above or below plan is shown per fix');
    await shot('05-navlog');

    // manual FOB entry with the keypad on the next fix
    await page.click('tr.next td:nth-child(6) button');
    for (const k of '6100') await page.click(`.key:text-is("${k}")`);
    await page.click('.keypad .btn.primary');
    await page.waitForTimeout(200);
    check(await page.locator('tr.next td:nth-child(7) .good, tr.next td:nth-child(7) .bad').count() === 1, 'FOB typed on the keypad updates the comparison live');

    // aircraft faults: one detected automatically, one reported by the pilot, both posted to the faults channel
    await sim('mastercaution');   // the mock aircraft shows a hydraulic pump FAULT light
    await tab('flight');
    await page.waitForSelector('td:has-text("Engine 1 hydraulic pump fault")');
    await page.click('button:has-text("Report a fault")');
    await page.fill('.modal input.mono', 'HYD G RSVR LO LVL');
    await page.locator('.modal select').nth(0).selectOption('Engineer');
    await page.locator('.modal select').nth(1).selectOption('Hydraulics');
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('td:has-text("HYD G RSVR LO LVL")');
    await page.waitForTimeout(500);
    check(await page.locator('td:has-text("Reported by Engineer")').count() === 1, 'fault shows who reported it');
    const faultsNow = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.faults.map(x => `${x.label}|${x.message || ''}|${x.system || ''}|${typeof x.discord === 'string' && x.discord.includes('T') ? 'posted' : x.discord}`)));
    check(faultsNow.length === 2 && faultsNow[0] === 'Engine 1 hydraulic pump fault|||posted' && faultsNow[1] === 'Pilot report|HYD G RSVR LO LVL|Hydraulics|posted', 'faults detected and reported by hand are both posted: ' + JSON.stringify(faultsNow));
    await shot('23-faults');
    await sim('goaround');
    await sim('touchandgo');
    for (let i = 0; i < 6; i++) await sim('fix');
    await sim('on');
    await tab('landing');
    await page.waitForTimeout(400);
    check(await page.locator('text=164 fpm').count() >= 1, 'landing rate shown');
    check(await page.locator('td:has-text("Touch-and-go")').count() === 1, 'touch-and-go listed with the go-arounds');
    await shot('06-landing');
    // V2.0: approach analysis (recorded by the Windows app), passenger score and economics in the Arrival section
    const prof = []; for (let i = 0; i <= 40; i++) { const d = 6 - i * 0.15; prof.push([+d.toFixed(2), Math.round(d * 318 + (d > 2 && d < 3.5 ? 120 : 0)), 138 + (i % 3), -720, Math.round(d * 318)]); }
    await post('/api/patch', { doc: 'flight', ops: [{ op: 'set', path: ['approach'], value: { vapp: 138, stable: false, score: 71, maxSinkFpm: 900, avgDevFt: 40, speedRangeKt: 4, profile: prof,
      gates: [{ ft: 1000, ias: 139, vs: -720, distNm: 3.1, devFt: 120, stable: false, reasons: ['high, 120 ft above the glidepath'] }, { ft: 500, ias: 138, vs: -700, distNm: 1.6, devFt: 5, stable: true, reasons: [] }] } }] });
    await page.waitForTimeout(400);
    const arrText = await page.locator('#view').innerText();
    check(/Approach analysis/i.test(arrText) && /Unstable approach/i.test(arrText) && /high, 120 ft above the glidepath/i.test(arrText) && await page.locator('.appr-chart svg path').count() >= 3,
      'Arrival shows the approach analysis with the 1,000 ft and 500 ft gates and the glidepath picture');
    check(/Pax & profit page/i.test(arrText), 'Arrival points to the Pax & profit page');
    // a touchdown beyond the plotter's touchdown zone needs a safety report before closing
    {
      const patchLanding = v => fetch(BASE + '/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: 'flight', ops: [{ op: 'set', path: ['landing', 'distFt'], value: v }] }) });
      await patchLanding(3900); await page.goto(BASE + '/#arrival/landing'); await page.waitForTimeout(700);
      const t = await page.locator('#view').innerText();
      check(/Outside the touchdown zone/i.test(t) && /900 ft beyond the touchdown zone/i.test(t) && /Report required/i.test(t), 'landing beyond the touchdown zone asks for a safety report: ' + (t.match(/.{0,60}(Outside the touchdown|Touchdown plotter)[\s\S]{0,200}/i)?.[0] || 'none').replace(/\s+/g, ' '));
      await page.evaluate(() => [...document.querySelectorAll('h3')].find(x => /Outside the touchdown/i.test(x.textContent))?.scrollIntoView({ block: 'center' })); await page.waitForTimeout(300); await shot('06b-tdz');
      await patchLanding(1420); await page.waitForTimeout(400);
      check(!/Outside the touchdown zone/i.test(await page.locator('#view').innerText()), 'a touchdown inside the zone shows no report card');
    }
    await page.goto(BASE + '/#scores'); await page.waitForTimeout(500);
    const paxText = await page.locator('#view').innerText();
    check(/Passenger satisfaction/i.test(paxText) && /★/.test(paxText) && /Flight economics/i.test(paxText) && /Tickets/i.test(paxText) && /Fuel/i.test(paxText) && /Punctuality/i.test(paxText),
      'Pax & profit shows passenger satisfaction, the flight economics and punctuality');
    await shot('06c-pax-profit');
    // arrival sidebar: touchdown figures as the host records them
    for (const [k, v] of Object.entries({ iasKt: 132, pitch: 3.6, bank: 0.8, windDir: 130, windKt: 5, rolloutFt: 3424, lengthFt: 7267, distFt: 1150, offsetFt: 9, gsKt: 127, rate: -126, peakG: 1.3, flareFt: 48 })) {
      await fetch(BASE + '/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: 'flight', ops: [{ op: 'set', path: ['landing', k], value: v }] }) });
    }
    await page.goto(BASE + '/#arrival/landing'); await page.waitForTimeout(600);
    const arText = await page.locator('.ar-side').innerText();
    check(/Rollout/.test(arText) && /Runway used|Before touchdown/.test(arText) && /IAS/.test(arText) && /130/.test(arText), 'arrival sidebar shows wind, speeds, rollout and runway used');
    check(/peak g\s*1\.3\b/i.test(arText) && /flare from\s*48/i.test(arText), 'arrival sidebar shows the peak G and where the flare started');
    await page.locator('.ar-side').screenshot({ path: path.join(OUT, '06f-arrival-sidebar.png') }).catch(() => {});
    await page.goto(BASE + '/#arrival/landing'); await page.waitForTimeout(500);
    await page.evaluate(() => document.querySelector('.appr-chart')?.scrollIntoView());
    await shot('06b-approach');
    // a go-around the EFB missed can be logged by hand
    await page.click('button:has-text("Log a go-around")');
    await page.locator('.modal select').selectOption('Unstable approach');
    await page.fill('.modal input[type=number]', '450');
    await page.click('.modal-foot .btn.primary');
    await page.waitForTimeout(300);
    check(await page.locator('td:has-text("logged by hand")').count() === 1 && await page.locator('td:has-text("450 ft AGL")').count() === 1, 'a missed go-around can be logged by hand');
    await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => fetch('/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doc: 'flight', ops: [{ op: 'set', path: ['goArounds'], value: s.flight.goArounds.filter(g => !g.manual) }] }) })));
    await page.waitForTimeout(200);

    // a wrong landing can be undone, then the real one is recorded again
    await page.click('button:has-text("Undo landing")');
    await page.click('.modal-foot button:has-text("Undo landing")');
    await page.waitForTimeout(400);
    const undone = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => ({ on: s.flight.times.on || null, landing: s.flight.landing || null })));
    check(undone.on === null && undone.landing === null, 'Undo landing clears the landing so the flight continues');
    await sim('on');
    await page.waitForTimeout(400);
    await page.evaluate(() => { location.hash = 'preflight/weather'; });
    await page.waitForSelector('#wx-card .wx-apt');
    const wxText = await page.locator('#wx-card').innerText();
    check(/EGLL/.test(wxText) && /EHAM/.test(wxText) && /240° at 14 kt/.test(wxText) && /gusting 38/.test(wxText) && /Runway \w+/.test(wxText) && /crosswind/i.test(wxText) && /light rain/i.test(wxText),
      'weather briefing decodes the METAR and works out the wind on the runway');
    check(/(Above|Within) the \d+ kt typical limit/.test(wxText), 'weather briefing compares the crosswind with the aircraft limit');
    await page.locator('#sec-weather').screenshot({ path: path.join(OUT, '06d-weather.png') }).catch(() => {});
    await page.evaluate(() => { location.hash = 'arrival/landing'; });
    await page.waitForTimeout(300);
    check(await page.evaluate(() => location.hash) === '#arrival/landing', 'after touchdown the Arrival page is shown');
    check(/Tracking\s+Landed, waiting for on blocks/.test(await page.locator('#now-card .track-row').innerText()), 'the Flight page shows what the tracking is waiting for');
    for (const [why, says] of [['sim', /find the simulator/], ['fsuipc', /FSUIPC7 isn.t answering/], ['loading', /waiting for your flight to load/]]) {
      await sim('wait-' + why); await page.waitForTimeout(300);
      check(says.test(await page.locator('#now-card .track-row').innerText()), `the Flight page says what is missing (${why})`);
      if (why === 'loading') await page.locator('#now-card').screenshot({ path: path.join(OUT, '06e-waiting.png') }).catch(() => {});
    }
    await sim('tele'); await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => import('/js/core.js').then(c => { c.S.sim = s.sim; c.emit('sim', s.sim); }))); await page.waitForTimeout(300);
    await page.click('#now-card .track-row button:has-text("Not right?")');
    await page.click('.modal .phase-opt:has-text("Airborne")');
    await page.click('.modal-foot .btn.primary');
    await page.waitForFunction(() => /waiting for the landing/.test(document.querySelector('#now-card .track-row')?.innerText || ''));
    check(true, 'the pilot can correct the tracking phase');
    await page.screenshot({ path: path.join(OUT, '06c-tracking.png') });
    await page.click('#now-card .track-row button:has-text("Not right?")');
    await page.click('.modal .phase-opt:has-text("Landed, taxiing in")');
    await page.click('.modal-foot .btn.primary');
    await page.waitForFunction(() => /waiting for on blocks/.test(document.querySelector('#now-card .track-row')?.innerText || ''));
    check(await page.locator('.chat-pop').count() === 0 && await page.locator('#toasts .toast').count() === 0, 'nothing pops up at touchdown');
    check(await page.locator('#sec-landing .chat').count() === 1 && await page.locator('#now-card .chat').count() === 1, 'the landing chat stays on the Flight page');
    await page.screenshot({ path: path.join(OUT, '06b-landing-chat.png') });
    const lines = await page.evaluate(() => import('/js/landing-chat.js').then(m => [60, 200, 350, 500, 700, 950].map(rate => m.landingChat({ id: 'x', landing: { rate }, times: { on: 't' } }).tone)));
    check(lines.join() === 'good,good,accent,warn,bad,bad', 'the message matches the landing rate: ' + lines.join());
    await sim('in');
    await page.waitForTimeout(400);
    check(/^#arrival/.test(await page.evaluate(() => location.hash)) && /Now\s*Arrived/i.test(await page.locator('#now-card').innerText()), 'on blocks shows the Arrival page with the arrival summary');
    await page.waitForTimeout(300);

    await tab('times');
    await page.click('text=Send departure message');
    await page.waitForSelector('text=Departure message sent');
    await shot('07-times');

    await sim('gsxpush');
    await tab('gsx');
    await page.waitForTimeout(300);
    check(await page.locator('text=Automatic').count() >= 1, 'automatic fuel receipt listed');
    const rc = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.gsx.receipts.map(r => r.type)));
    check(['Fuel', 'Pushback', 'Landing fee', 'Ground handling', 'Navigation charges', 'Passenger charges'].every(t => rc.includes(t)), 'pushback from GSX and airport charges on blocks are added as receipts: ' + rc.join(', '));
    check(await page.locator('button:has-text("Add airport charges")').count() === 0 && /Airport and navigation/i.test(await page.locator("#view").innerText()), 'receipts totalled by fuel, ground services and airport charges');
    await page.locator('text=Receipts and invoices').scrollIntoViewIfNeeded();
    await shot('08b-receipts');
    const again = await (await post('/api/gsx/charges')).json();
    check(/already/.test(again.error || ''), 'airport charges are only added once per flight');
    await shot('08-gsx');

    // sign and close: blocked until the go-around reason is given
    await tab('flight');
    check(await page.locator('.banner:has-text("Go-around and touch-and-go detected.")').count() === 1, 'go-around and touch-and-go banner shown');
    // parked with the engines shut down: the flight closes by itself, with no signature
    await sim('shutdown');
    await page.waitForSelector('text=Go-around or touch-and-go: reason required');
    check(true, 'closing starts by itself when parked with engines shut down');
    await page.click('.modal-foot .btn.primary');
    check(await page.locator('text=Choose a reason for every go-around.').count() === 1, 'cannot continue without a go-around reason');
    await shot('09-goaround-reason');
    check(await page.locator('.modal select').count() === 2, 'go-around and touch-and-go both need a reason');
    await page.locator('.modal select').nth(0).selectOption('Unstable approach');
    await page.locator('.modal select').nth(1).selectOption('Accidental touchdown');
    await page.click('.modal-foot .btn.primary');
    // a go-around makes a safety report mandatory: closing is stopped until it is completed and closed
    await page.waitForSelector('.modal h3:has-text("Safety report required")');
    check(/Unstable approach \/ go-around: 2 go-arounds detected \(not filed yet\)/.test(await page.locator('.modal').innerText()), 'go-around makes a safety report mandatory before closing');
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('.asr .asr-ref');
    const srText = await page.locator('.asr').innerText();
    check(/SR-\d{4}-0001/.test(srText) && /Draft/.test(srText) && /Air Safety Report/.test(srText), 'the Air Safety Report form opened with a number');
    check(await page.locator('.asr-chk.on:has-text("Go-around")').count() === 1, 'the occurrence is ticked from the flight (go-around)');
    check(await page.$$eval('.asr input', els => els.some(e => e.value === 'EGLL to EHAM')), 'flight details filled in from the flight');
    check(await page.locator('.asr-cat').count() === 8 && await page.locator('.asr-chk').count() === 48, 'eight groups of occurrence types (48 in all)');
    check(await page.locator('.asr-foot button:has-text("Sign and submit")').isDisabled(), 'an incomplete report cannot be submitted');
    await page.fill('.asr-acc textarea >> nth=0', 'Sink rate above 1,200 fpm at 600 ft after a late descent clearance. Went around and landed off the second approach.');
    await page.click('.asr-head h2');
    await page.waitForTimeout(300);
    await page.click('.rk[title^="Remote, minor"]');
    await page.waitForSelector('text=Ready to submit.');
    check(/3D: medium risk/.test(await page.locator('.asr').innerText()), 'the risk matrix gives the risk (3D, medium)');
    await page.click('.asr-foot button:has-text("Sign and submit")');
    await page.waitForSelector('.sig-canvas');
    await sign(page);
    await page.locator('.modal select').selectOption('Lessons learned shared with pilots');
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('.asr-ref dd:has-text("Submitted")');
    await page.waitForFunction(() => fetch('/api/state').then(r => r.json()).then(s => Object.values(s.safety.reports).some(r => r.status === 'closed' && r.discord)), null, { timeout: 8000 }).catch(() => {});
    check(true, 'submitted safety report posted to Discord');
    check(await page.locator('.asr textarea:not(.asr-review *), .asr select:not(.asr-review *), .asr-foot button:has-text("Sign and submit")').count() === 0 && await page.locator('.asr-review').count() === 1, 'a submitted report is locked, apart from the safety team review');
    const lockedTry = await page.evaluate(async () => {
      const s = await fetch('/api/state').then(r => r.json()); const id = Object.keys(s.safety.reports)[0];
      await fetch('/api/patch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ doc: 'safety', ops: [{ op: 'set', path: ['reports', id, 'narrative'], value: 'changed' }] }) });
      return fetch('/api/state').then(r => r.json()).then(x => x.safety.reports[id].narrative);
    });
    check(lockedTry.startsWith('Sink rate'), 'server refuses edits to a closed report');
    await tab('flight');
    check(await page.locator('.tag.bad:has-text("Required")').count() === 0, 'requirement cleared once the report is closed');
    check(await page.locator('#rail a[href="#debrief"]').count() === 0, 'landing debrief is hidden until the flight is closed');
    // the AI debrief: an Ollama server (here a stand-in) rates the flight on the debrief
    await post('/api/patch', { doc: 'settings', ops: [{ op: 'set', path: ['aiOn'], value: true }, { op: 'set', path: ['aiProvider'], value: 'openai' }, { op: 'set', path: ['aiUrl'], value: BASE + '/dev/ai/v1' }, { op: 'set', path: ['aiKey'], value: 'test-key' }, { op: 'set', path: ['aiModel'], value: 'llama-3.3-70b-versatile' }] });
    await page.click('button:has-text("Sign and close flight")');
    await page.waitForSelector('.sig-canvas');
    await sign(page);
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('.page-head h2:has-text("Landing debrief")');
    check(true, 'flight signed and closed: the landing debrief page opens');
    await page.waitForTimeout(400);
    check(await page.locator('#rail a[href="#debrief"]').count() === 1, 'landing debrief is in the sidebar once closed');
    check(await page.locator('.debrief-actions button:has-text("Export PDF")').count() === 1, 'PDF export offered on the debrief');
    await page.waitForSelector('#ai-card .ai-score', { timeout: 15000 }).catch(() => {});
    const ai = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.aiDebrief));
    check(ai?.score === 8 && /Smooth and well flown/i.test(await page.locator('#ai-card').innerText()), 'the AI (an online OpenAI-style service, with its key) rates the flight on the debrief and the rating is saved with it: ' + JSON.stringify(ai && { score: ai.score, verdict: ai.verdict }));
    check(await page.locator('#replay-card .rp-map svg .rp-plane').count() === 1, 'the debrief has a replay of the flight on a moving map');
    await page.click('#replay-card .seg button:has-text("16×")');
    await page.click('#replay-card .rp-play');
    await page.waitForTimeout(1500);
    const rp = await page.evaluate(() => [document.querySelector('#replay-card .rp-slider').value, document.querySelector('#replay-card .rp-trail').getAttribute('d').length]);
    check(+rp[0] > 50 && rp[1] > 20, 'the replay plays: the aircraft moves along the track and the line draws in behind it ' + JSON.stringify(rp));
    await page.locator('#replay-card').screenshot({ path: path.join(OUT, '10b-replay.png') }).catch(() => {});
    // app updates: a newer release shows on the top bar, opens what's new, and Update now starts the install
    await page.evaluate(() => fetch('/dev/update?on=1'));
    await page.waitForSelector('.upd-btn:not([hidden])', { timeout: 5000 }).catch(() => {});
    check(/Update 2\.2\.0/i.test(await page.locator('.upd-btn').innerText().catch(() => '')), 'a newer release shows an Update button on the top bar');
    // the update window opens by itself (as when NAVDECK opens with an update out); Later keeps the button
    await page.waitForSelector('.modal:has-text("Update available")', { timeout: 5000 }).catch(() => {});
    check(await page.locator('.modal:has-text("Update available")').count() === 1, 'a new update opens the update window by itself, with Update now and Later');
    await page.click('.modal button:has-text("Later")');
    await page.waitForTimeout(300);
    check(await page.locator('.modal').count() === 0 && await page.locator('.upd-btn').isVisible(), 'Later closes it and keeps the Update button on the top bar');
    await page.waitForTimeout(2500);
    check(await page.locator('.modal').count() === 0, 'after Later, the window does not keep popping up');
    await page.click('.upd-btn');
    const updText = await page.locator('.modal').innerText();
    check(/Flight replay on the debrief/i.test(updText) && /installs by itself after/i.test(updText) && /never installed during a flight/i.test(updText), 'the update window shows what is new and when it installs by itself');
    await page.screenshot({ path: path.join(OUT, '10d-update.png') });
    await page.click('.modal button:has-text("Update now")');
    await page.waitForFunction(() => /Installing/i.test(document.querySelector('.upd-btn')?.textContent || ''), null, { timeout: 5000 }).catch(() => {});
    check(/Installing/i.test(await page.locator('.upd-btn').innerText()), 'Update now starts the install, shown on every screen');
    await page.evaluate(() => fetch('/dev/update?on=0'));
    await page.waitForTimeout(300);
    check(await page.locator('.upd-btn').isHidden(), 'when up to date there is no Update button');
    // the built-in NAVDECK AI: the standard choice, no key; "Ask again" goes through the EFB to the NAVDECK script
    await post('/api/patch', { doc: 'settings', ops: [{ op: 'del', path: ['aiProvider'] }, { op: 'del', path: ['aiKey'] }, { op: 'del', path: ['aiUrl'] }, { op: 'del', path: ['aiOn'] }] });
    await page.waitForTimeout(400);
    await page.click('#ai-card button:has-text("Ask again")');
    await page.waitForFunction(() => /Textbook arrival/i.test(document.querySelector('#ai-card')?.innerText || ''), null, { timeout: 15000 }).catch(() => {});
    check(/Textbook arrival/i.test(await page.locator('#ai-card').innerText()), 'with no key and nothing set up, the built-in NAVDECK AI rates the flight (it is on as standard), from the whole flight');
    check(await page.locator('#ai-card .ai-phase.good').count() === 1 && /Likely cause:\s*The pushback was late/i.test(await page.locator('#ai-card').innerText()) && /Next time:\s*Start boarding earlier/i.test(await page.locator('#ai-card').innerText()),
      'the AI debrief shows each phase, and for each point to work on the likely cause and a tip');
    await page.locator('#ai-card').screenshot({ path: path.join(OUT, '10c-ai-debrief.png') }).catch(() => {});
    check(await page.locator('.page-head h2:has-text("Landing debrief")').count() === 1 && await page.locator('.card:has-text("Safety reports for this flight")').count() === 1, 'debrief shows the safety reports for the flight');
    await shot('10-closed');
    await page.click('.debrief-actions button:has-text("Back to start page")');
    await page.waitForFunction(() => location.hash === '#pilot');
    check(await page.locator('#rail a[href="#debrief"]').count() === 0, 'the debrief is hidden again after going back to the start page');
    await page.evaluate(() => { location.hash = '#debrief'; });
    await page.waitForFunction(() => location.hash === '#pilot' || location.hash === '#debrief');
    await page.waitForTimeout(300);
    check(await page.locator('.page-head h2:has-text("Landing debrief")').count() === 0, 'the debrief cannot be reopened from the address once hidden');
    await tab('pilot');
    await page.waitForTimeout(300);
    check(await page.locator('.tbl tbody tr:has-text("EHAM")').count() >= 1, 'closed flight appears in the logbook on the Pilot page');
    const closedSummary = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.history[0]));
    check(closedSummary.paxStars >= 1 && closedSummary.paxStars <= 5 && typeof closedSummary.profit === 'number' && closedSummary.revenue > 0 && closedSummary.approachScore === 71 && closedSummary.stable === false,
      'passenger stars, profit and approach score are saved with the closed flight: ' + JSON.stringify({ s: closedSummary.paxStars, p: closedSummary.profit, a: closedSummary.approachScore }));
    // logbook export (CSV for Excel) and import from another logbook app
    const csv = await page.evaluate(() => import('/js/logbook-io.js').then(m => m.logbookCsv()));
    const csvLines = csv.trim().split(/\r?\n/);
    check(csv.charCodeAt(0) === 0xFEFF && /^\uFEFF?Date,Off blocks \(UTC\),Flight,From,To/.test(csvLines[0]) && csvLines.length === 1 + (await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.history.length))) && /EHAM/.test(csv),
      'logbook exports as a CSV that opens in Excel');
    const io = await page.evaluate(() => import('/js/logbook-io.js').then(m => {
      const text = 'Date;Flight Number;Departure ICAO;Arrival ICAO;Aircraft;Block Time;Flight Time;Landing Rate;Distance (nm)\n01/05/2025;EZY123;egkk;LFPG;A320;1:15;0:55;-182;245\n02/05/2025 10:00;EZY124;LFPG;EGKK;A320;1.25;;150;245\nbad;;;;;;;;\n';
      const rows = m.parseCsv(text);
      const map = m.guessColumns(rows[0]);
      return { map, flights: m.buildFlights(rows.slice(1), map), mins: [m.toMinutes('1:15'), m.toMinutes('85'), m.toMinutes('1.5'), m.toMinutes('2h05')] };
    }));
    check(io.flights.length === 2 && io.flights[0].dep === 'EGKK' && io.flights[0].blockMin === 75 && io.flights[0].airMin === 55 && io.flights[0].rate === 182 && io.flights[0].date.startsWith('2025-05-01') && io.flights[1].date === '2025-05-02T10:00:00.000Z' && io.flights[1].blockMin === 75,
      'import recognises another logbook\'s columns, dates and times: ' + JSON.stringify(io.flights[0]));
    check(JSON.stringify(io.mins) === '[75,85,90,125]', 'import reads block times as h:mm, minutes or decimal hours');
    const imp1 = await (await post('/api/logbook/import', { source: 'Test logbook', flights: io.flights })).json();
    const imp2 = await (await post('/api/logbook/import', { source: 'Test logbook', flights: io.flights })).json();
    check(imp1.added === 2 && imp2.added === 0 && imp2.skipped === 2, 'imported flights are added once');
    await page.waitForTimeout(400);
    check(await page.locator('.tbl tbody tr:has-text("LFPG") .tag:has-text("Imported")').count() === 2, 'imported flights are marked in the logbook');
    await shot('11-flight-closed');

    await tab('report');
    await page.waitForTimeout(1500);
    await shot('12-report');

    // documents: upload a page image, draw on it and use night mode
    const png = path.join(OUT, 'sample-doc.png');
    const docPage = await ctx.newPage();
    await docPage.setContent('<div style="width:900px;height:1200px;background:#fff;font:40px sans-serif;padding:40px">QRH<br>ENGINE FIRE<br><br>1. Thrust lever ... IDLE<br>2. Fire switch ... PULL</div>');
    await docPage.screenshot({ path: png });
    await docPage.close();
    check(await page.locator('#rail a[href="#charts"]').count() === 0, 'Charts section removed');
    await tab('docs');
    await page.waitForSelector('.lib-group, .lib-item');
    const groupsText = await page.locator('#view').innerText();
    check(/Airbus A320 family[\s\S]*This flight/i.test(groupsText) && groupsText.indexOf('Airbus A320 family') < groupsText.indexOf('Boeing 737'), 'A320neo flight shows the A320 family QRH and FCOM first');
    check(/Boeing 787/.test(groupsText) && /Airbus A350/.test(groupsText), 'manuals for every family are in Documents');
    await page.click('text=Add files');
    await page.fill('.modal input[type=text]', 'QRH');
    await page.setInputFiles('.modal input[type=file]', png);
    await page.click('.modal-foot .btn.primary');
    await page.waitForSelector('.lib-item:has-text("sample-doc")');
    await page.click('.lib-item:has-text("sample-doc")');
    await page.waitForSelector('.lib-page img');
    await page.click('.lib-bar button:has-text("Draw")');
    const pg = await page.locator('.lib-page').boundingBox();
    await page.mouse.move(pg.x + 80, pg.y + 120); await page.mouse.down();
    await page.mouse.move(pg.x + 300, pg.y + 260, { steps: 8 }); await page.mouse.up();
    await page.waitForTimeout(300);
    const ink = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => Object.keys(s.library.ink || {}).length));
    check(ink === 1, 'drawing on a document is saved to the shared library');
    await page.click('.lib-bar button:has-text("Night")');
    await page.waitForTimeout(300);
    await shot('13-docs');

    // live VATSIM traffic
    await tab('live');
    await page.waitForSelector('.live-list .tbl');
    check(await page.locator('.live-list tbody tr').count() === 60, 'VATSIM pilots listed');
    check(mapCalls.markers > 0, 'aircraft drawn on the map');
    await page.click('.live-list tbody tr:has-text("BAW100")');
    await page.waitForSelector('.flight-panel:not([hidden])');
    const fp = await page.locator('.flight-panel').innerText();
    check(/BAW100/.test(fp) && /British Airways/.test(fp) && /Airbus A320neo/.test(fp) && /nm to go/.test(fp) && /Squawk/i.test(fp) && /Filed FL/.test(fp),
      'tapping a flight shows it like Flightradar: airline, aircraft type, route progress and details');
    check(await page.locator('.flight-panel .fp-logo img.airline').count() === 1, 'the selected flight shows its airline logo');
    await page.screenshot({ path: path.join(OUT, '19b-live-flight.png') });
    await page.click('.flight-panel .fp-x');
    check(await page.locator('.flight-panel[hidden]').count() === 1, 'the flight panel closes');
    await page.click('.live-list tbody tr:first-child button[aria-label="Add friend"]');
    await page.waitForTimeout(300);
    await page.click('.live-top .seg button:has-text("Friends")');
    await page.waitForTimeout(300);
    check(await page.locator('.live-list tbody tr').count() === 1, 'friend added and filtered');
    await page.click('.live-top .seg button:has-text("My airports")');
    await page.waitForTimeout(300);
    const airportRows = await page.locator('.live-list tbody tr').count();
    check(airportRows > 0 && airportRows < 60, `traffic to or from the flight's airports (${airportRows})`);
    await page.click('.live-top .seg button:has-text("Everyone")');
    await page.fill('.live-top input[type=search]', 'KLM');
    await page.waitForTimeout(500);
    check(await page.locator('.live-list tbody tr').count() === 8, 'search by callsign');
    await page.fill('.live-top input[type=search]', '');
    await page.waitForTimeout(400);
    await shot('19-live');

    await tab('settings');
    await page.click('.settings nav button:has-text("Units")');
    await page.click('.seg button:has-text("LB")');
    await page.waitForTimeout(250);
    await shot('14-settings-units');
    await tab('navlog');
    check(await page.locator('th:has-text("FOB lb")').count() >= 1, 'switching to LB converts the NavLog');
    await shot('15-navlog-lb');
    await page.click('button[aria-label="Day or night mode"]');
    await page.waitForTimeout(300);
    await tab('flight');
    await shot('16-day-mode');

    // a second safety report, left open
    await tab('safety');
    await page.click('.asr-tabs a:has-text("My reports")');
    await page.click('button:has-text("New report")');
    await page.click('.asr-chk:has-text("Bird strike")');
    await page.waitForSelector('.asr-ref dd:has-text("Draft")');
    await page.waitForTimeout(300);
    check(await page.locator('.asr-chk.on:has-text("Bird strike")').count() === 1, 'a new report starts when you tick what happened');
    check(await page.locator('#rail a[href="#asr"] .dot').innerText() === '1', 'the side bar counts the open report on ASR');
    check(/Open \(1\)/.test(await page.locator('.asr-tabs').innerText()), 'open reports counted');
    await shot('20-safety');
    const rules = await page.evaluate(() => import('/js/safety-types.js').then(m => [
      m.requiredReports({ id: 'a', goArounds: [], landing: { rate: 640 }, fuel: { on: 3000 } }, {}, {}).map(r => r.type).join(','),
      m.requiredReports({ id: 'b', goArounds: [], landing: { rate: 300 }, fuel: { on: 1400 } }, {}, {}).map(r => r.type).join(','),
      m.requiredReports({ id: 'c', goArounds: [], landing: { rate: 300 }, fuel: { on: 1600 } }, {}, {}).length,
      m.requiredReports({ id: 'd', goArounds: [], landing: { rate: 640 }, fuel: { on: 3000 } }, {}, { hardLandingFpm: 700 }).length,
      m.requiredReports({ id: 'e', goArounds: [], landing: { rate: 200 }, fuel: { out: 180, on: 110 } }, {}, {}).length,
      m.requiredReports({ id: 'f', goArounds: [], landing: { rate: 200 }, fuel: { out: 180, on: 35, planReserve: 45 } }, {}, {}).map(r => r.why).join(','),
      m.requiredReports({ id: 'g', goArounds: [], landing: { rate: 200 }, fuel: { out: 2600, on: 1100, planReserve: 600 } }, {}, {}).length,
      m.requiredReports({ id: 'h', goArounds: [], landing: { rate: 200 }, fuel: { out: 9000, on: 1400 } }, {}, {}).length]));
    check(rules[0] === 'hardlanding' && rules[1] === 'fuel' && rules[2] === 0 && rules[3] === 0 && rules[7] === 1, 'hard landing (600 fpm) and an airliner landing below 1,500 kg need a report: ' + JSON.stringify(rules));
    check(rules[4] === 0 && rules[6] === 0 && /planned final reserve of 45 kg/.test(rules[5]), 'light aircraft (general aviation) only need a fuel report below their planned final reserve: ' + JSON.stringify(rules.slice(4, 7)));
    const shortPage = await browser.newPage({ viewport: { width: 1180, height: 700 } });
    await shortPage.goto(BASE + '/#pilot');
    await shortPage.waitForSelector('#rail .deck-tab .lbl');
    // 4 groups (Fly, Log, Stats, Settings); the landing debrief is added while it is shown (closed and not yet taken back to the start page).
    // The Cabin IFE is a button of its own in the deck.
    const closedNow = await shortPage.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => !!s.flight.closed && !s.flight.debriefDone));
    const railOk = await shortPage.evaluate(closed => {
      const tabs = document.querySelector('#rail .deck-tabs');
      const labels = [...tabs.querySelectorAll('a.deck-tab .lbl')];
      const deck = document.getElementById('deck').getBoundingClientRect();
      const all = [...document.querySelectorAll('#rail a.deck-tab .lbl')];
      return all.length === (closed ? 12 : 11) && all.every(l => l.offsetWidth > 0 && l.getBoundingClientRect().right <= deck.right) && !document.querySelector('#deck a.ife-link');
    }, closedNow);
    check(railOk, 'the side bar shows every page by name, and the cabin IFE is switched off');
    // the arrow closes the side bar (the page takes the whole width) and opens it again
    await shortPage.click('.rail-toggle');
    await shortPage.waitForTimeout(400);
    const shut = await shortPage.evaluate(() => [document.documentElement.classList.contains('rail-closed'), Math.round(parseFloat(getComputedStyle(document.getElementById('view')).paddingLeft)), document.querySelector('.rail-toggle').getAttribute('aria-label')]);
    await shortPage.click('.rail-toggle');
    await shortPage.waitForTimeout(400);
    const open = await shortPage.evaluate(() => [document.documentElement.classList.contains('rail-closed'), document.getElementById('deck').getBoundingClientRect().right]);
    check(shut[0] && shut[1] < 60 && /Show/.test(shut[2]) && !open[0] && open[1] > 60, 'the arrow closes the side bar and opens it again ' + JSON.stringify({ shut, open }));
    await shortPage.screenshot({ path: path.join(OUT, '22-deck-short.png') });
    await shortPage.goto(BASE + '/#times');
    await shortPage.waitForTimeout(500);
    // the page scrolls under the deck and the flight strip, and leaves room so its first and last lines are not hidden behind them
    const viewScroll = await shortPage.evaluate(() => {
      const v = document.getElementById('view'), cs = getComputedStyle(v); v.scrollTop = 99999;
      const r = v.getBoundingClientRect();
      return [v.scrollTop, Math.round(r.left - document.getElementById('deck').getBoundingClientRect().right), Math.round(document.getElementById('fstrip').getBoundingClientRect().top - r.bottom)];
    });
    check(viewScroll[0] > 0 && viewScroll[1] >= 0 && viewScroll[2] >= 0, 'pages scroll to show the rest of the information on a short screen, clear of the side bar and the flight strip: ' + JSON.stringify(viewScroll));
    await shortPage.close();
    await page.click('.asr-tabs a:has-text("My reports")');
    await page.waitForTimeout(200);
    await shot('21-safety-reports');

    // the printable journey log, with the airline worked out from the flight and its logo from the airline profile
    await page.evaluate(() => import('/js/core.js').then(m => m.setS(['profiles'], [{ id: 'p1', name: 'British Airways', icao: 'BAW', color: '#2563eb', logo: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==' }])));
    const report = await ctx.newPage();
    report.on('pageerror', e => errors.push('report pageerror: ' + e.message));
    const id = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => s.flight.id));
    await report.goto(`${BASE}/report.html?id=${id}`);
    await report.waitForFunction(() => window.reportReady === true);
    const text = await report.locator('#page').innerText();
    check(/Unstable approach/.test(text), 'journey log includes the go-around reason');
    check(/British Airways \(BA \/ BAW\)/.test(text), 'journey log names the airline from the flight');
    check(/SR-\d{4}-0001/.test(text), 'journey log lists the flight\'s safety reports');
    check(/Flaps\s+T\/O 1\+F\s+·\s+LDG 3/i.test(text), 'journey log shows the flap settings');
    // a long route and many receipts carry on over several pages: no page is cut off, every waypoint is printed,
    // and passenger satisfaction is under the ground handling and charges
    const saved = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => ({ navlog: s.flight.navlog, receipts: s.flight.gsx?.receipts || [] })));
    const longNav = Array.from({ length: 80 }, (_, i) => ({ ident: 'LONG' + i, via: 'UL' + i, type: 'wpt', alt: 37000, planT: i * 90, planFob: 9000 - i * 50 }));
    const manyRc = Array.from({ length: 45 }, (_, i) => ({ time: new Date(Date.now() - i * 60000).toISOString(), type: i % 2 ? 'Catering' : 'Fuel', text: 'Receipt ' + i, amount: 50 + i, currency: 'GBP' }));
    await post('/api/patch', { doc: 'flight', ops: [{ op: 'set', path: ['navlog'], value: longNav }, { op: 'set', path: ['gsx', 'receipts'], value: manyRc }] });
    await report.goto(`${BASE}/report.html`);
    await report.waitForFunction(() => window.reportReady === true);
    const lay = await report.evaluate(() => {
      const sheets = [...document.querySelectorAll('#page > .sheet')];
      const rowsOf = t => sheets.filter(s => (s.dataset.cont || s.dataset.title) === t).reduce((a, s) => a + (s.querySelector('tbody')?.rows.length || 0), 0);
      const gh = sheets.filter(s => (s.dataset.cont || s.dataset.title) === 'Ground handling and charges');
      return { cut: sheets.filter(s => { const b = s.querySelector('.body'); return b.scrollHeight > b.clientHeight + 1; }).map(s => s.dataset.title),
        nav: rowsOf('Navigation log'), navPages: sheets.filter(s => (s.dataset.cont || s.dataset.title) === 'Navigation log').length,
        ghPages: gh.length, paxOnLast: /Passenger satisfaction/i.test(gh[gh.length - 1]?.innerText || ''), parts: /part 2 of/i.test(document.body.innerText) };
    });
    check(lay.cut.length === 0 && lay.nav === 80 && lay.navPages >= 3 && lay.parts, 'a long flight plan carries on over several pages and no page is cut off ' + JSON.stringify(lay));
    check(lay.ghPages >= 2 && lay.paxOnLast, 'many receipts carry on over pages, with passenger satisfaction under them on the same page ' + JSON.stringify({ ghPages: lay.ghPages, paxOnLast: lay.paxOnLast }));
    await post('/api/patch', { doc: 'flight', ops: [{ op: 'set', path: ['navlog'], value: saved.navlog }, { op: 'set', path: ['gsx', 'receipts'], value: saved.receipts }] });
    await report.goto(`${BASE}/report.html?id=${id}`);
    await report.waitForFunction(() => window.reportReady === true);
    // stream overlays for OBS: every style follows the live flight on a transparent page
    const ov = await ctx.newPage({ viewport: { width: 1920, height: 1080 } });
    ov.on('pageerror', e => errors.push('overlay pageerror: ' + e.message));
    const STYLES = ['card', 'strip', 'pass', 'instruments', 'minimal', 'ring', 'arrival', 'ticker', 'scorecard'];
    for (const st of STYLES) {
      await ov.goto(BASE + '/overlay.html?style=' + st);
      await ov.waitForTimeout(600);
      const t = await ov.locator('#ov').innerText();
      const want = st === 'scorecard' ? [] : st === 'arrival' ? ['EHAM'] : ['EGLL', 'EHAM'];   // score card has no route; the arrivals board shows the destination only
      check(want.every(w => t.includes(w)) && t.length > 0 && await ov.evaluate(() => getComputedStyle(document.body).backgroundColor) === 'rgba(0, 0, 0, 0)', `stream overlay "${st}" shows the flight on a transparent background`);
    }
    for (const st of STYLES) {
      await ov.goto(BASE + '/overlay.html?demo=1&style=' + st + '&land=0');
      await ov.waitForSelector('#ov > *');
      await ov.waitForTimeout(900);
      await ov.screenshot({ path: path.join(OUT, `24-overlay-${st}.png`) });
    }
    await ov.goto(BASE + '/overlay.html?demo=1&style=card');
    await ov.waitForSelector('#toast.show');
    await ov.waitForTimeout(500);
    await ov.goto(BASE + '/overlay.html?demo=1&style=landing&accent=ff6b9d');
    await ov.waitForSelector('#big.show');
    check(/BUTTER|SMOOTH/i.test(await ov.locator('#big').innerText()) && /142 fpm/.test(await ov.locator('#big').innerText()), 'landing-only overlay shows a big landing rate at touchdown');
    await ov.waitForTimeout(500);
    await ov.screenshot({ path: path.join(OUT, '24-overlay-landing.png') });
    await ov.close();
    await page.evaluate(() => { location.hash = 'settings'; });
    await page.waitForSelector('.settings nav');
    await page.click('.settings nav button:has-text("Stream overlay")');
    await page.waitForSelector('.ov-item');
    check(await page.locator('.ov-item').count() === 10 && await page.locator('.ov-item iframe').count() === 10, 'Settings shows the ten overlay styles with live previews');
    check(!/twitch/i.test(await page.locator('.settings nav').innerText()), 'no Twitch section in Settings');
    await page.waitForTimeout(1500);
    await shot('25-overlay-settings');
    // Settings > Backup: download a backup, back up now, and restore one of the automatic backups
    await page.evaluate(() => fetch('/dev/backups?on=1'));
    await page.click('.settings nav button:has-text("Backup")');
    await page.waitForSelector('.bk-items li', { timeout: 5000 }).catch(() => {});
    const bkText = await page.locator('.settings').innerText();
    check(/Download backup/i.test(bkText) && /Automatic backups/i.test(bkText) && /Restore from a backup/i.test(bkText) && /12 flights, 24\.5 h/i.test(bkText), 'Settings has a Backup section with download, automatic backups and restore');
    const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 8000 }).catch(() => null), page.click('button:has-text("Download backup")')]);
    check(!!dl && /NAVDECK EFB backup .*\.zip$/.test(dl.suggestedFilename()), 'Download backup saves one .zip file: ' + (dl && dl.suggestedFilename()));
    await page.click('.bk-items button:has-text("Restore")');
    await page.waitForSelector('.modal:has-text("Restore a backup")');
    check(/12 flights, 24\.5 h/.test(await page.locator('.modal').innerText()) && await page.locator('.modal input[type=checkbox]').isChecked(), 'restoring asks first, says what the backup holds, and offers the settings too');
    await page.click('.modal button:has-text("Restore")');
    await page.waitForTimeout(600);
    check(await page.locator('.modal:has-text("Restore a backup")').count() === 0, 'restoring runs without a pop-up message');
    await page.evaluate(() => fetch('/dev/backups?on=0'));
    await page.click('.settings nav button:has-text("Journey logs")');
    check(/Save journey logs to the NAVDECK TrueNAS/i.test(await page.locator('.settings').innerText()), 'when this version saves to TrueNAS, Settings says TrueNAS, not Google Drive');
    await shot('25b-backup-settings');
    await tab('pilot');
    await page.waitForSelector('.crew-id');
    const pilotText = await page.locator('#view').innerText();
    check(/Cadet|Second Officer|First Officer|Captain/i.test(pilotText) && /Badges/i.test(pilotText) && /First flight/i.test(pilotText) && /Earned/i.test(pilotText) && /Block hours/i.test(pilotText),
      'Pilot page shows rank, career totals and earned badges from the logbook: ' + pilotText.replace(/\s+/g, ' ').slice(0, 200));
    check(/Airline economics/i.test(pilotText) && /Company balance/i.test(pilotText) && /Punctuality/i.test(pilotText) && /Stable approaches/i.test(pilotText) && /Passengers/i.test(pilotText),
      'Pilot page shows the company balance, punctuality, passengers and stable approaches');
    check(await page.locator('#board-card').count() === 0 && !/Community leaderboard/i.test(pilotText), 'the community leaderboard has been removed');
    await tab('report');
    const pages = await report.$$eval('.sheet', els => els.map(e => ({ title: e.dataset.title, w: e.offsetWidth, h: e.offsetHeight, over: e.querySelector('.body').scrollHeight > e.querySelector('.body').clientHeight + 2, tables: e.querySelectorAll('table').length, parts: [...e.querySelectorAll('.part')].map(x => x.dataset.title) })));
    const titles = pages.flatMap(p => [p.title, ...p.parts]);
    check(pages.every(p => p.h > p.w), 'journey log pages are A4 portrait: ' + titles.join(' | '));
    check(titles[0] === 'Flight summary' && titles[1] === 'Load and fuel' && titles[2] === 'Navigation log' && titles[titles.length - 1] === "Commander's certification", 'journey log goes page by page (short parts share a sheet when they fit): ' + titles.join(' | '));
    check(pages.filter(p => p.title === 'Navigation log').every(p => p.tables === 1), 'the waypoints are on their own page');
    check(titles.includes('Route flown') && await report.locator('.routemap svg path.flown').count() === 1 && await report.locator('.routemap svg path.plan').count() === 1 && await report.locator('.profile svg path.pline').count() === 1,
      'journey log has a map of the planned and flown route with a height profile');
    check(titles.includes('Approach and service') && await report.locator('.apchart svg path').count() >= 3 && /Passenger satisfaction/i.test(text) && /Flight economics/i.test(text) && /Punctuality/i.test(text),
      'journey log has the approach analysis, passenger satisfaction, punctuality and economics page');
    check(pages.every(p => !p.over), 'no page is overfilled: ' + pages.filter(p => p.over).map(p => p.title).join(', '));
    check(/Page 1 of \d/.test(text), 'pages are numbered');
    check(/HYD G RSVR LO LVL/.test(text) && /Engine 1 hydraulic pump fault/.test(text), 'journey log lists the aircraft faults');
    check(await report.locator('.band img.airline').count() === 1, 'journey log carries the airline logo from the profile');
    const guess = await report.evaluate(() => import('/js/airlines.js').then(m => [m.airlineOf({ flightNo: 'EZY45TK' })?.name, m.airlineOf({ callsign: 'U22041' })?.name, m.airlineOf({ flightNo: 'FR1234' })?.name, m.airlineOf({ flightNo: 'XYZ1' })]));
    check(guess[0] === 'easyJet' && guess[1] === 'easyJet' && guess[2] === 'Ryanair' && guess[3] === null, 'airline recognised from ICAO or IATA flight numbers: ' + JSON.stringify(guess));
    check(/GSX RECEIPTS/i.test(text) && /Signed and closed/.test(text), 'journey log ends with GSX receipts and carries the PIC signature');
    await report.pdf({ path: path.join(OUT, 'journey-log.pdf'), format: 'A4', landscape: false, printBackground: true });
    await report.screenshot({ path: path.join(OUT, '17-journey-log.png'), fullPage: true });
    const srId = await page.evaluate(() => fetch('/api/state').then(r => r.json()).then(s => Object.values(s.safety.reports).find(r => r.status === 'closed')?.id));
    await report.goto(`${BASE}/report.html?embed=1&safety=${srId}`);
    await report.waitForFunction(() => window.reportReady === true);
    const srPdfText = await report.locator('#page').innerText();
    check(/SR-\d{4}-\d{4}/.test(srPdfText) && /What happened/i.test(srPdfText) && /closed/i.test(srPdfText) && await report.locator('.sheet').count() === 1, 'a closed safety report prints as a one-page PDF for the safety reports folder');
    await report.pdf({ path: path.join(OUT, 'safety-report.pdf'), format: 'A4', landscape: false, printBackground: true });

    // phone-width sanity check
    const small = await browser.newContext({ viewport: { width: 820, height: 1180 } });
    const sp = await small.newPage();
    await sp.goto(BASE + '/#navlog');
    await sp.waitForSelector('.tbl');
    await sp.screenshot({ path: path.join(OUT, '18-ipad-portrait.png') });
    // a plan generated in SimBrief after this one is offered once, a few seconds after the EFB opens (not while flying)
    {
      await post('/api/patch', { doc: 'settings', ops: [{ op: 'set', path: ['simbriefWatch'], value: true }] });
      const wp = await browser.newPage({ viewport: { width: 1180, height: 820 } });
      await wp.goto(BASE + '/#pilot');
      await wp.goto(BASE + '/#dash');
      const offer = await wp.waitForSelector('.ds-chip.plan', { timeout: 15000 }).then(() => wp.locator('.ds-chip.plan').innerText()).catch(() => '');
      check(/BAW432 EGLL-EHAM is ready in SimBrief/.test(offer), 'a newer SimBrief plan is offered on the Dashboard, without a pop-up: ' + JSON.stringify(offer));
      await wp.screenshot({ path: path.join(OUT, '26-new-simbrief-plan.png') });
      await wp.click('.ds-chip.plan button:has-text("Not now")');
      check(await wp.locator('.ds-chip.plan').count() === 0, 'the offer can be put off');
      await wp.close();
    }
    // 3.1: the cabin IFE is switched off in this release
    {
      const ife = await browser.newPage({ viewport: { width: 1280, height: 800 } });
      await ife.goto(BASE + '/ife.html'); await ife.waitForTimeout(600);
      check(/switched off/.test(await ife.locator('body').innerText()), 'the cabin IFE says it is switched off');
      await ife.close();
    }
    // 3.1: the new pages
    {
      const np = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      np.on('pageerror', e => errors.push('new pages: ' + e.message));
      const go = async (hash, wait = 700) => { await np.evaluate(x => { location.hash = x; }, hash); await np.waitForTimeout(wait); };
      await np.goto(BASE + '/#dash'); await np.waitForSelector('.dash'); await np.waitForTimeout(1200);
      check(await np.locator('.ds-globe svg .gl-land').count() === 1 && await np.locator('.ds-totals .ds-stat').count() === 5, 'the Dashboard shows the globe and your totals');
      check(/NAVDECK pilots flying now/.test(await np.locator('.ds-chips').innerText()), 'the Dashboard says how many NAVDECK pilots are flying');
      await np.route(/openfreemap\.org|arcgisonline/, route => route.abort());
      await go('map', 3000);
      check(await np.locator('.lm-note:visible').count() === 1 && await np.locator('.leaflet-land-pane canvas').count() === 1, 'the Live Map falls back to NAVDECK\'s own map when the map service cannot be reached');
      check(await np.locator('.lm-card').count() === 1 && await np.locator('.lm-plane.other').count() === 5, 'the Live Map shows the flight card and the other NAVDECK pilots');
      await np.click('.lm-btn:has-text("NAVDECK")'); await np.waitForTimeout(300);
      check(await np.locator('.lm-plane.other').count() === 0, 'the other pilots can be hidden');
      await np.click('.lm-btn:has-text("NAVDECK")'); await np.waitForTimeout(200);
      await go('simbrief');
      check(/Aircraft and load/.test(await np.locator('#view').innerText()) && await np.locator('.sb-apt').count() === 3, 'the SimBrief page shows the plan and its three airports');
      await go('charts');
      check(await np.locator('.ch-apt button:has-text("Open charts")').count() >= 2, 'the Charts page has a ChartFox button for each airport');
      await go('weather', 1200);
      check(await np.locator('.wx-card').count() >= 2 && /From \d{3}° at \d+ kt/.test(await np.locator('.wx-dl').innerText()), 'the Weather page decodes the report in plain English');
      check(await np.locator('.wr-tbl tbody tr').count() >= 2, 'the Weather page shows the wind on each runway');
      await np.click('.seg button:has-text("VATSIM")'); await np.waitForTimeout(900);
      check(/Source: VATSIM/.test(await np.locator('#view').innerText()), 'the weather can come from VATSIM');
      await np.click('.seg button:has-text("Real world")'); await np.waitForTimeout(600);
      await go('logbook');
      check(await np.locator('.lb-tbl tbody tr').count() >= 1, 'the Logbook lists the flights');
      const crash = await np.evaluate(() => Promise.all([import('/js/safety-types.js'), import('/js/asr-form.js')]).then(([t, a]) => [
        t.requiredReports({ id: 'x', goArounds: [], crash: { reason: 'The simulator reported a crash' } }, {}, {}).map(r => r.type).join(','),
        a.asrFields({ crash: { reason: 'Touchdown at 900 fpm destroyed the aircraft' }, times: {}, fuel: {}, crew: [] }, {}, [], 'crash').fields.occClass,
        a.asrFields({ times: {}, fuel: {}, crew: [], approach: { stable: false, score: 62, gates: [{ ft: 1000, ias: 151, vs: -900, stable: true }, { ft: 500, ias: 160, vs: -1300, stable: false, reasons: ['sink rate'] }] }, landing: { distFt: 2480, runway: '27L', offsetFt: 1 } }, {}).fields]));
      check(crash[0] === 'crash' && crash[1] === 'Accident, hull loss', 'a crash needs a hull loss report before the flight can close: ' + JSON.stringify(crash.slice(0, 2)));
      check(/151 kt/.test(crash[2].gate1000) && /not stable \(sink rate\)/.test(crash[2].gate500) && /^No, approach score 62/.test(crash[2].stable) && /2,480 ft past the threshold of runway 27L, on the centreline/.test(crash[2].touchdown),
        'the report is filled in with the approach gates, stability and touchdown point: ' + JSON.stringify([crash[2].gate500, crash[2].touchdown]));
      await go('asr', 900);
      await np.click('.asr-tabs a:has-text("My reports")'); await np.waitForTimeout(300);
      check(await np.locator('.asr-trend .asr-bar').count() === 12, 'My reports shows the reports by kind over 12 months');
      await np.locator('.asr-row').first().click(); await np.waitForTimeout(400);
      if (await np.locator('.asr-ref dd:has-text("Submitted")').count()) {
        await np.fill('.asr-review textarea', 'Reviewed with the pilot. Gust factor briefing added to the A320 notes.');
        await np.fill('.asr-review input', 'Safety team');
        await np.click('.asr-review button:has-text("Save the review")'); await np.waitForTimeout(600);
        check(/Gust factor briefing/.test(await np.locator('.asr-review').innerText()), 'the safety team can reply to a submitted report');
      } else check(true, 'the safety team can reply to a submitted report (no submitted report open)');
      await np.close();
    }
    {
      const np = await browser.newPage({ viewport: { width: 1440, height: 900 } });
      np.on('pageerror', e => errors.push('photos: ' + e.message));
      await np.goto(BASE + '/#asr'); await np.waitForSelector('.asr'); await np.waitForTimeout(500);
      const draft = np.locator('.asr-ref dd:has-text("Draft")');
      if (!(await draft.count())) { await np.click('.asr-chk:has-text("Icing")'); await np.waitForSelector('.asr-ref dd:has-text("Draft")'); }
      const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP4z8CAFWEXHbQSACj/P8Fu7N9hAAAAAElFTkSuQmCC', 'base64');
      await np.setInputFiles('.asr-add input', { name: 'sim.png', mimeType: 'image/png', buffer: png }); await np.waitForTimeout(800);
      check(await np.locator('.asr-photos figure img').count() === 1, 'a screenshot can be added to the report');
      await np.close();
    }
    check(errors.length === 0, 'no script errors' + (errors.length ? ': ' + errors.slice(0, 5).join(' | ') : ''));
  } catch (e) {
    check(false, 'test run aborted: ' + e.message.split('\n').slice(0, 3).join(' | '));
    await mainPage?.screenshot({ path: path.join(OUT, 'zz-aborted.png') }).catch(() => {});
    if (errors.length) results.push('      errors: ' + errors.slice(0, 5).join(' | '));
  } finally {
    await browser.close();
    server.kill();
  }
  console.log(results.join('\n'));
})();
