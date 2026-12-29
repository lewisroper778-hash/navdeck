// Every simulator variable the app asks SimConnect for must be a real one. SimConnect only complains at run time, inside
// the simulator, so a wrong name is not seen by any other test. The list (simvar-names.txt) comes from the CC0 package
// msfs-simconnect-api-wrapper 4.7.0, taken from the MSFS SDK documentation.
const fs = require('fs'), path = require('path');
const known = new Set(fs.readFileSync(path.join(__dirname, 'simvar-names.txt'), 'utf8').split(/\r?\n/).filter(Boolean));
const code = fs.readFileSync(path.join(__dirname, '..', 'host', 'SimConnectLink.cs'), 'utf8');
const asked = [...code.matchAll(/^\s*\("([^"]+)", "[^"]+"\)|, \("([^"]+)", "[^"]+"\)|"ENG FAILED:\d"/gm)].map(m => (m[1] || m[2] || 'ENG FAILED').replace(/:\d+$/, ''));
const wrong = asked.filter(n => !known.has(n));
console.log(`${asked.length} simulator variables checked`);
if (asked.length < 40 || wrong.length) { console.error('Not real simulator variables: ' + (wrong.join(', ') || '(list not found)')); process.exit(1); }
