import { applyRateLimit, isSafeHttpsUrl, parseJsonBody } from './_rateLimit.js';

export const maxDuration = 60;

const BROWSERLESS_SESSION = 'https://production-sfo.browserless.io/session';
const ALLOWED_BROWSERLESS_HOSTS = ['browserless.io'];
const BASE = 'https://www.educationboardresults.gov.bd';
const HOME = BASE + '/v2/home';

const VALID_BOARDS = new Set([
  'dhaka',
  'rajshahi',
  'chittagong',
  'comilla',
  'barisal',
  'sylhet',
  'jessore',
  'dinajpur',
  'mymensingh',
  'madrasah',
  'tec',
]);

function json(res, data, status = 200) {
  return res.status(status).json(data);
}

function boardCode(v) {
  const m = {
    chattogram: 'chittagong',
    comilla: 'comilla',
    cumilla: 'comilla',
    jashore: 'jessore',
    jessore: 'jessore',
    barishal: 'barisal',
    sylhet: 'sylhet',
    dinajpur: 'dinajpur',
    mymensingh: 'mymensingh',
    rajshahi: 'rajshahi',
    dhaka: 'dhaka',
    madrasah: 'madrasah',
    technical: 'tec',
    tec: 'tec',
  };
  return m[String(v || '').toLowerCase().trim()] || String(v || '').toLowerCase().trim();
}

function boardLabel(v) {
  const m = {
    dhaka: 'Dhaka',
    rajshahi: 'Rajshahi',
    chittagong: 'Chittagong',
    comilla: 'Comilla',
    barisal: 'Barisal',
    sylhet: 'Sylhet',
    jessore: 'Jessore',
    dinajpur: 'Dinajpur',
    mymensingh: 'Mymensingh',
    madrasah: 'Madrasah',
    tec: 'Technical',
  };
  return m[boardCode(v)] || String(v || '');
}

function valid(v) {
  const currentYear = new Date().getUTCFullYear() + 1;
  const yearNum = Number(v.year);
  if (!['ssc', 'hsc'].includes(v.exam)) return 'Select SSC or HSC/equivalent.';
  if (!/^\d{4}$/.test(v.year) || yearNum < 1995 || yearNum > currentYear) return 'Invalid examination year.';
  if (!VALID_BOARDS.has(v.board)) return 'Select a valid education board.';
  if (!/^\d{1,10}$/.test(v.roll)) return 'Enter a valid roll number.';
  if (!/^\d{1,15}$/.test(v.reg)) return 'Enter a valid registration number.';
  return null;
}

async function sessionKey() {
  const raw = process.env.BOARD_SESSION_SECRET || process.env.BROWSERLESS_TOKEN;
  if (!raw) throw new Error('Browserless session secret is not configured.');
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(raw)));
}

async function signSession(payload) {
  const { EncryptJWT } = await import('jose');
  return new EncryptJWT(payload)
    .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
    .setIssuedAt()
    .setExpirationTime('2m')
    .encrypt(await sessionKey());
}

async function readSession(token) {
  const { jwtDecrypt } = await import('jose');
  const { payload } = await jwtDecrypt(String(token), await sessionKey());
  if (!payload.browserQL || !payload.stop) throw new Error('Result browser session is invalid.');
  if (!isSafeHttpsUrl(payload.browserQL, ALLOWED_BROWSERLESS_HOSTS) || !isSafeHttpsUrl(payload.stop, ALLOWED_BROWSERLESS_HOSTS)) {
    throw new Error('Result browser session host is invalid.');
  }
  return payload;
}

async function createBrowserlessSession() {
  const token = process.env.BROWSERLESS_TOKEN;
  if (!token) throw new Error('Browserless API token is not configured.');
  const r = await fetch(`${BROWSERLESS_SESSION}?token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: 180000, processKeepAlive: 150000, stealth: true, browser: 'chromium' }),
    signal: AbortSignal.timeout(15000),
  });
  const raw = await r.text();
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {}
  if (!r.ok || !data?.browserQL || !data?.stop) {
    throw new Error(data?.error || 'Could not create the secure browser session.');
  }
  if (!isSafeHttpsUrl(data.browserQL, ALLOWED_BROWSERLESS_HOSTS) || !isSafeHttpsUrl(data.stop, ALLOWED_BROWSERLESS_HOSTS)) {
    throw new Error('Unexpected browser session host returned.');
  }
  return data;
}

async function stopBrowserlessSession(stopUrl) {
  if (!stopUrl || !isSafeHttpsUrl(stopUrl, ALLOWED_BROWSERLESS_HOSTS)) return;
  try {
    await fetch(stopUrl, { method: 'DELETE', signal: AbortSignal.timeout(5000) });
  } catch {}
}

async function bql(url, query, operationName, timeoutMs = 20000) {
  let last = 'Browser service request failed.';
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query, variables: {}, operationName }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    const raw = await r.text();
    let data = null;
    try {
      data = JSON.parse(raw);
    } catch {}
    if (r.status === 429 && attempt < 1) {
      await new Promise((resolve) => setTimeout(resolve, 500 * (attempt + 1)));
      continue;
    }
    if (!r.ok) throw new Error(data?.errors?.map((e) => e.message).join('; ') || `${last} (HTTP ${r.status})`);
    if (data?.errors?.length) throw new Error(data.errors.map((e) => e.message).join('; '));
    return data?.data || {};
  }
  throw new Error(last);
}

function gqlSetSelect(selector, label, alias) {
  const s = JSON.stringify(selector);
  const l = JSON.stringify(label);
  return `${alias}: evaluate(content: """(()=>{const s=document.querySelector(${s});if(!s)return false;const target=${l};const o=[...s.options].find(x=>x.textContent.trim().toLowerCase()===target.trim().toLowerCase());if(!o)return false;s.value=o.value;s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));return s.value;})()""") { value }`;
}

function gqlSetAnySelect(label, alias) {
  const l = JSON.stringify(label);
  return `${alias}: evaluate(content: """(()=>{const target=${l};for(const s of document.querySelectorAll('select')){const o=[...s.options].find(x=>x.textContent.trim().toLowerCase()===target.trim().toLowerCase());if(o){s.value=o.value;s.dispatchEvent(new Event('input',{bubbles:true}));s.dispatchEvent(new Event('change',{bubbles:true}));return s.value}}return false})()""") { value }`;
}

async function startBrowserSession(v) {
  const session = await createBrowserlessSession();
  try {
    const board = gqlSetSelect('select[name="board"]', boardLabel(v.board), 'setBoard');
    const exam = gqlSetSelect('select[name="exam"]', v.exam === 'hsc' ? 'HSC/Alim/Equivalent' : 'SSC/Dakhil/Equivalent', 'setExam');
    const year = gqlSetSelect('select[name="year"]', v.year, 'setYear');
    const resultType = gqlSetAnySelect('Individual/Detailed Result', 'setResultType');
    const query = `mutation StartBoardResult {
      goto(url: ${JSON.stringify(HOME)}, waitUntil: domContentLoaded) { status }
      waitBoard: waitForSelector(selector: "select[name='board']", timeout: 15000) { selector }
      ${board}
      ${exam}
      ${year}
      ${resultType}
      fillRoll: type(selector: "input[name='roll']", text: ${JSON.stringify(v.roll)}) { time }
      fillReg: type(selector: "input[name='reg']", text: ${JSON.stringify(v.reg)}) { time }
      waitCaptcha: waitForSelector(selector: "input[name='captcha'], #captcha", timeout: 10000) { selector }
      screenshot(selector: "img[src*='captcha'], img[id*='captcha'], img[alt*='captcha']", type: png) { base64 }
    }`;
    const data = await bql(session.browserQL, query, 'StartBoardResult');
    const image = data?.screenshot?.base64;
    if (!image) throw new Error('The official security image could not be loaded.');
    const token = await signSession({
      browserQL: session.browserQL,
      stop: session.stop,
      exam: v.exam,
      year: v.year,
      board: v.board,
      roll: v.roll,
      reg: v.reg,
    });
    return { session: token, image: `data:image/png;base64,${image}` };
  } catch (e) {
    await stopBrowserlessSession(session.stop);
    throw e;
  }
}

function parseSubjectGrades(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((s) => s.trim()).filter(Boolean);
  const start = lines.findIndex((s) => /Subject-wise Grade\/Marks/i.test(s));
  if (start < 0) return [];
  const grades = [];
  const pending = [];
  for (let i = start + 1; i < lines.length; i++) {
    const line = lines[i];
    if (/^\d{3}$/.test(line)) {
      pending.push(line);
      continue;
    }
    let m = line.match(/^(\d{3})\s+(.+?)\s+(\d{2,3})\s+(A\+|A-|A|B|C|D|F)$/i);
    if (m) {
      grades.push({ code: m[1], subject: m[2].trim(), marks: m[3], grade: m[4].toUpperCase() });
      pending.length = 0;
      continue;
    }
    const codeAndSubject = line.match(/^(\d{3})\s+(.+)$/);
    if (codeAndSubject) {
      pending.push(codeAndSubject[1]);
      continue;
    }
    m = line.match(/^(.+?)\s+(\d{2,3})\s+(A\+|A-|A|B|C|D|F)$/i);
    if (m && !/^\d+$/.test(m[1].trim())) {
      grades.push({ code: pending.join('-'), subject: m[1].trim(), marks: m[2], grade: m[3].toUpperCase() });
      pending.length = 0;
    }
  }
  return grades;
}

function parseBrowserlessText(text, v) {
  const t = String(text || '').replace(/\r/g, '').trim();
  const find = (re) => {
    const m = t.match(re);
    return m ? m[1].trim() : '';
  };
  const grades = parseSubjectGrades(t);
  const out = {
    roll: find(/Roll No\s+([^\n]+)/i) || v.roll,
    reg: find(/Registration No\s+([^\n]+)/i) || v.reg,
    name: find(/Name of Student\s+([^\n]+)/i),
    fatherName: find(/Father's Name\s+([^\n]+)/i),
    motherName: find(/Mother's Name\s+([^\n]+)/i),
    board: find(/Board\s+([^\n]+?)(?=\s+Session|\n)/i) || boardLabel(v.board),
    group: find(/Group\s+(.+?)(?=\s+Type:)/i),
    examType: find(/Type:\s*(.+?)(?=\s+Gender|\n)/i),
    dob: find(/Date of Birth\s+([^\n]+)/i),
    institute: find(/Name of Institute\s+([^\n]+)/i),
    result: find(/Result\s+(.+?)(?=\s+GPA=|\n)/i),
    gpa: find(/GPA=\[?([0-9.]+)\]?/i),
    grades,
  };
  if (!out.name && !out.gpa && !out.result && !out.grades.length) return null;
  return out;
}

async function finishBrowserSession(v, sessionToken, captcha) {
  const s = await readSession(sessionToken);
  if (s.exam !== v.exam || s.year !== v.year || s.board !== v.board || s.roll !== v.roll || s.reg !== v.reg) {
    throw new Error('The result session does not match this request.');
  }
  try {
    const query = `mutation SubmitBoardResult {
      fillCaptcha: type(selector: "input[name='captcha'], #captcha", text: ${JSON.stringify(captcha)}) { time }
      clickSubmit: click(selector: "input[type='submit'], button[type='submit']", visible: true) { time }
      waitResult: waitForFunction(fn: "() => /Student Information Summary|Result of HSC|Result of SSC/i.test(document.body?.innerText || '')", timeout: 20000) { time }
      bodyText: text(selector: "body") { text }
    }`;
    const data = await bql(String(s.browserQL), query, 'SubmitBoardResult', 26000);
    const text = data?.bodyText?.text || '';
    if (/security code|robot prevention|captcha|incorrect/i.test(text) && !/Student Information Summary|Result of HSC|Result of SSC/i.test(text)) {
      throw new Error('Security code is incorrect or expired. Refresh the image and try again.');
    }
    const result = parseBrowserlessText(text, v);
    if (!result) {
      throw new Error('The official result page did not return a readable result. The CAPTCHA may be wrong or the session may have expired.');
    }
    return result;
  } finally {
    await stopBrowserlessSession(String(s.stop || ''));
  }
}

export default async function handler(req, res) {
  res.setHeader('Allow', 'POST');
  if (req.method !== 'POST') return json(res, { error: 'Method not allowed.' }, 405);

  const limitResult = await applyRateLimit(req, res, {
    scope: 'board-result',
    limit: 12,
    windowMs: 10 * 60 * 1000,
  });
  if (!limitResult.allowed) {
    return json(res, { error: 'Too many board result requests. Please wait a few minutes and try again.' }, 429);
  }

  let body;
  try {
    body = parseJsonBody(req);
  } catch {
    return json(res, { error: 'Invalid JSON request body.' }, 400);
  }

  try {
    const exam = String(body.exam || '').toLowerCase().trim();
    const year = String(body.year || '').trim();
    const board = boardCode(body.board);
    const roll = String(body.roll || '').replace(/\D/g, '');
    const reg = String(body.reg || '').replace(/\D/g, '');
    const v = { exam, year, board, roll, reg };
    const err = valid(v);
    if (err) return json(res, { error: err }, 400);

    const captcha = String(body.captcha || '').trim();
    if (String(body.action || 'result') === 'captcha' || !body.session || !captcha) {
      const started = await startBrowserSession(v);
      return json(res, { ok: true, needsCaptcha: true, session: started.session, image: started.image, expiresIn: 110 });
    }
    if (!/^[A-Za-z0-9+\-*/=?]{1,20}$/.test(captcha)) {
      return json(res, { error: 'Invalid security code format.' }, 400);
    }
    const result = await finishBrowserSession(v, String(body.session), captcha);
    return json(res, { ok: true, result, source: 'Official Education Board Results via Browserless' });
  } catch (e) {
    console.error('Board result API error:', e);
    const msg = String(e?.message || 'Could not reach the result service right now.');
    return json(res, { error: msg }, /incorrect|expired|security code|invalid/i.test(msg) ? 400 : 502);
  }
}
