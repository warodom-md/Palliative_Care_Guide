#!/usr/bin/env node
// Dose tests: type extreme values into the calculators and read what it shows.
// Expected values follow the rules the app itself states; change them only when the source changes.
// Run: node test-doses.js   ($CHROME = path to a Chromium browser)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { pathToFileURL } = require('url');

const url = (f) => pathToFileURL(path.resolve(__dirname, f)).href;
const BROWSERS = [
  process.env.CHROME || '',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
];
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// Helpers put into each page
function helpers() {
  const T = window.T = { fails: [], count: 0 };
  T.tick = () => new Promise(r => setTimeout(r, 30));
  T.text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '(missing)');
  T.all = (s) => [...document.querySelectorAll(s)];
  T.button = (re) => T.all('button').find(b => re.test(T.text(b)));
  T.click = async (el) => { el.click(); await T.tick(); };
  T.set = async (el, v) => {
    const select = el.tagName === 'SELECT';
    Object.getOwnPropertyDescriptor((select ? HTMLSelectElement : HTMLInputElement).prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event(select ? 'change' : 'input', { bubbles: true }));
    await T.tick();
  };
  T.check = (name, ok, got) => {
    T.count++;
    if (!ok) T.fails.push(`${name}\n      shows: ${String(got).slice(0, 200)}`);
    const bad = T.text(document.getElementById('root')).match(/.{0,60}(NaN|Infinity|undefined|(?<![\d.] ?|[A-Za-z])-\d+(\.\d+)? ?(mg|mcg)\b).{0,30}/);
    if (bad) T.fails.push(`${name}: impossible number on screen\n      shows: ${bad[0]}`);
  };
}

// ---- Opioid calculator ----
async function opioid() {
  const { check, set, click, text, all, button, fails } = T;
  const $ = (s) => document.querySelector(s);
  const dose = () => $('input[aria-label="Dose 1"]');
  const from = () => $('select[aria-label="Current opioid 1"]');
  const big = () => text($('[data-result] > div > div.flex'));
  const result = () => text($('[data-result]'));
  const draft = () => text($('pre'));
  await click(button(/^Prescription draft/));
  await click(button(/^0%$/));
  const targets = [...$('#op-to').options].map(o => o.value);

  for (const to of targets) {
    await set($('#op-to'), to);
    await set(dose(), '60');
    check(`60 mg morphine to ${to}: a result`, /^\d/.test(big()) && !/N\/A: enter/.test(draft()), big());
    for (const v of ['', '0', '-60']) {
      await set(dose(), v);
      check(`Current dose "${v}" to ${to}: N/A`, big() === 'N/A', big());
      check(`Current dose "${v}" to ${to}: no rescue dose`, /Breakthrough \(PRN\)[^]*N\/A/.test(result()) && !/\d (mg|mcg)\b/.test(result().split('Breakthrough')[1]), result());
      check(`Current dose "${v}" to ${to}: no draft order`, draft() === 'N/A: enter the current opioid dose.', draft());
    }
  }

  // Thai CPG Table 9.1.3 edges (no reduction). Above 584 mg/day is outside the table and is not pinned here.
  await set($('#op-to'), 'fentanyl_patch');
  for (const [ome, want] of [['19.5', 'N/A'], ['20', '12mcg/hr'], ['44', '12mcg/hr'], ['45', '25mcg/hr'], ['134', '25mcg/hr'], ['135', '50mcg/hr'], ['494', '125mcg/hr'], ['495', '150mcg/hr'], ['584', '150mcg/hr']]) {
    await set(dose(), ome);
    check(`${ome} mg oral morphine to patch: ${want}`, big() === want, big());
  }
  // Above the Thai table: US label Table 2 bands (175-300 mcg/h), N/A above 1124 mg/day, never a guess
  for (const [ome, want] of [['585', '175mcg/hr'], ['674', '175mcg/hr'], ['675', '200mcg/hr'], ['1124', '300mcg/hr'], ['1125', 'N/A'], ['5000', 'N/A']]) {
    await set(dose(), ome);
    check(`${ome} mg oral morphine to patch: ${want}`, big() === want, big());
    if (want === 'N/A') check(`${ome} mg to patch: no draft order for a patch`, !/Fentanyl Transdermal Patch \d/.test(draft()), draft());
    if (want === 'N/A') check(`${ome} mg to patch: no breakthrough dose in the draft`, /Breakthrough dose not calculated/.test(draft()) && !/Injection .*mg/.test(draft().split('2.')[1] || ''), draft());
  }
  await set($('#op-to'), 'fentanyl_parenteral');
  for (const [ome, want] of [['584', '3600mcg/day'], ['585', '4200mcg/day'], ['1124', '7200mcg/day'], ['1125', 'N/A']]) {
    await set(dose(), ome);
    check(`${ome} mg oral morphine to IV/SC fentanyl: ${want}`, big() === want, big());
  }
  await set(dose(), '30');
  check('30 mg oral morphine to IV/SC fentanyl: also shows the opioid-naive 100 : 1 figure', /100 : 1 gives about 4\.2 mcg\/h/.test(result()), result());
  await set($('#op-to'), 'fentanyl_patch');
  await click(button(/^25%$/));
  await set(dose(), '60');
  await set($('#op-to'), 'morphine_parenteral');
  check('60 mg oral, 25% off, to IV/SC morphine: 15 mg/day', big() === '15mg/day', big());
  check('Same: rescue 1.5 - 2.3 mg SC', /1\.5 - 2\.3 mg/.test(result()), result());
  await set(dose(), '600');
  await set($('#op-to'), 'tramadol_oral');
  check('600 mg morphine to tramadol: over-maximum warning', /Above the tramadol maximum/.test(result()) && /exceeds tramadol max/.test(draft()), result());
  await set($('#op-to'), 'codeine_oral');
  check('600 mg morphine to codeine: over-maximum warning', /Above the codeine maximum/.test(result()) && /exceeds codeine max/.test(draft()), result());
  for (const to of targets) {
    await set($('#op-to'), to);
    await set(dose(), '99999');
    check(`99999 mg to ${to}: no broken number`, /^(\d|N\/A)/.test(big()), big());
  }

  // Morphine-naive
  await click(button(/^Morphine-naive/));
  const generic = /2\. If severe pain needs SC\/IV: Morphine Injection \(10 mg\/mL\) 4-10 mg \(50 kg or more\)/;
  for (const v of ['', '0', '-60']) {
    await set($('#op-weight'), v);
    check(`Naive, weight "${v}": no weight-based dose`, generic.test(draft()), draft());
    await set($('#op-naive-ir'), v);
    check(`Naive, 24 h total "${v}": no long-acting dose`, !/After 24 h/.test(result()), result());
  }
  await set($('#op-weight'), '30');
  check('Naive, 30 kg: 1.5-6 mg', /1\.5-6 mg SC\/IV/.test(draft()), draft());
  await set($('#op-weight'), '500');
  check('Naive, 500 kg: stays 4-10 mg', /4-10 mg SC\/IV/.test(draft()), draft());
  await set($('#op-naive-ir'), '5');
  check('Naive, 5 mg in 24 h: below the smallest long-acting strength', /MST Continus: below[^]*Kapanol: below/.test(result()), result());
  return { count: T.count, fails };
}

// Before a reload: leave a fentanyl patch as the current opioid
async function savePatch() {
  const { set, click, button } = T;
  await click(button(/^Not naive/));
  await set(document.querySelector('select[aria-label="Current opioid 1"]'), 'fentanyl_patch');
  return true;
}
async function afterReload() {
  const { check, text, fails } = T;
  const dose = document.querySelector('input[aria-label="Dose 1"]').value;
  const big = text(document.querySelector('[data-result] > div > div.flex'));
  check('Reopened with a patch as current opioid: no dose filled in', Number(dose) === 0 && big === 'N/A', `${dose} → ${big}`);
  return { count: T.count, fails };
}

// ---- Palliative Prognostic Index ----
async function ppi() {
  const { check, click, button, all, text, fails } = T;
  for (const b of all('button')) {
    if (document.body.textContent.includes('Total PPI Score')) break;
    if (/Dying/.test(text(b))) await click(b);
  }
  const score = () => text(all('span').find(s => text(s) === 'Total PPI Score').parentElement);
  const pick = async (...labels) => { for (const l of labels) await click(button(l)); };
  const low = [/^PPS ≥ 60%/, /^Normal \/ Mild/, /^Absent/, /^No \(0\)/];
  await pick(...low);
  await click(all('button').filter(b => text(b) === 'No (0)')[1]);
  check('PPI all lowest: 0, over 6 weeks', /Score0\(|Score 0 ?\(/.test(score()) && /> 6 weeks \(|survival > 6 weeks/.test(score()), score());
  const is = (name, n, want) => check(name, new RegExp(`Score ?${n}\\(`).test(score()) && score().includes(want), score());
  await pick(/^PPS 10 - 20%/);
  is('PPI 4: over 6 weeks', '4', 'survival > 6 weeks');
  await pick(/^Moderate reduction/);
  is('PPI 5: under 6 weeks', '5', 'survival < 6 weeks');
  await pick(/^PPS 30 - 50%/, /^Severe/, /^Present/);
  is('PPI 6: under 6 weeks', '6', 'survival < 6 weeks');
  await pick(/^PPS 10 - 20%/, /^Yes \(\+3\.5\)/, /^Yes \(\+4\)/);
  is('PPI all highest: 15, under 3 weeks', '15', 'survival < 3 weeks');
  return { count: T.count, fails };
}

async function main() {
  const exe = BROWSERS.find(p => fs.existsSync(p));
  if (!exe) throw new Error('No Edge or Chrome found on this system.');
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'pcg-dose-'));
  const browser = spawn(exe, [
    '--headless=new', '--disable-gpu', ...(process.env.CHROME ? ['--no-sandbox'] : []), '--no-first-run',
    '--remote-debugging-port=0', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
    `--user-data-dir=${profile}`, '--window-size=1280,1000', 'about:blank',
  ], { stdio: 'ignore' });

  try {
    let port, target;
    for (let i = 0; i < 100 && !port; i++) {
      await sleep(100);
      try { port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0].trim(); } catch (e) {}
    }
    for (let i = 0; i < 50 && !target; i++) {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find(t => t.type === 'page');
      if (!target) await sleep(100);
    }
    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    let id = 0;
    const pending = new Map();
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); pending.get(msg.id)?.(msg); };
    const send = (method, params) => new Promise((resolve, reject) => {
      const n = ++id;
      const timer = setTimeout(() => reject(new Error(method + ' timed out')), 90000);
      pending.set(n, (msg) => { clearTimeout(timer); msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result); });
      ws.send(JSON.stringify({ id: n, method, params }));
    });
    const run = async (fn) => {
      const r = await send('Runtime.evaluate', { expression: `(${fn})()`, returnByValue: true, awaitPromise: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
      return r.result.value;
    };
    const load = async (file) => {
      await send('Page.navigate', { url: url(file) });
      await sleep(1500);
      await run(helpers);
    };

    const results = [];
    await load('opioid-calculator.html');
    results.push(await run(opioid));
    await run(savePatch);
    await load('opioid-calculator.html');
    results.push(await run(afterReload));
    await load('palliative-care-guide.html');
    results.push(await run(ppi));
    ws.close();

    const fails = results.flatMap(r => r.fails);
    fails.forEach(f => console.log('FAIL  ' + f));
    console.log(`\n${results.reduce((n, r) => n + r.count, 0)} dose checks, ${fails.length} failures`);
    process.exitCode = fails.length ? 1 : 0;
  } finally {
    browser.kill('SIGKILL');
    await sleep(500);
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

main().catch((e) => { console.error('Test error:', e.message); process.exit(1); });
