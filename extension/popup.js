// The popup: shows the result of the last refresh and the settings form.
// The real work happens in background.js, so closing the popup doesn't stop it.

const $ = (id) => document.getElementById(id);
const STUCK_MS = 2 * 60 * 1000;

const OUTCOMES = {
  saved: (r) => ({ cls: r.readError ? 'err' : 'ok', text: r.readError
    ? (r.readError === 'not_signed_in'
      ? 'Not signed in to Claude in this profile. Sign in and try again.'
      : 'Couldn\u2019t read the usage figures. Claude may have changed the page.')
    : 'Sent \u2713',
  sub: r.readError ? 'The failed attempt was recorded on the dashboard.' : figuresLine(r.figures) }),
  missing: (r) => ({ cls: 'err', text: r.message }),
  unreachable: () => ({ cls: 'err', text: 'Couldn\u2019t reach your dashboard. Nothing was saved.', retry: true }),
  bad_key: () => ({ cls: 'err', text: 'Dashboard refused the data: check the secret key in Settings.' }),
  refused: (r) => ({ cls: 'err', text: 'Dashboard refused the data.', sub: r.detail }),
  not_configured: () => ({ cls: 'err', text: 'Fill in Settings first.' }),
  crashed: (r) => ({ cls: 'err', text: 'Something went wrong in the extension.', sub: r.detail }),
};

function figuresLine(f) {
  if (!f) return '';
  const five = `5-hour ${Math.round(f.fiveHour.percent)}%${f.fiveHour.resetsAt ? '' : ' (not started)'}`;
  const parts = [five, `weekly ${Math.round(f.weekly.percent)}%`];
  if (f.modelWeekly) parts.push(`${f.modelWeekly.name} ${Math.round(f.modelWeekly.percent)}%`);
  if (f.duet) parts.push(`Duet $${f.duet.usedUsd.toFixed(2)} / $${f.duet.limitUsd} used`);
  else if (f.duetCreditUsd != null) parts.push(`Duet $${f.duetCreditUsd.toFixed(2)} left`);
  if (f.duetDaily) parts.push(`24h $${f.duetDaily.usedUsd.toFixed(2)} / $${f.duetDaily.limitUsd}`);
  return parts.join(' \u00b7 ');
}

const timeOf = (iso) => new Date(iso).toLocaleString(undefined, { weekday: 'short', hour: '2-digit', minute: '2-digit' });

function box(cls, html) {
  const d = document.createElement('div');
  d.className = `result ${cls}`;
  d.innerHTML = html;
  return d;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function render() {
  const { settings, lastResult, lastTest } = await chrome.storage.local.get(['settings', 'lastResult', 'lastTest']);
  const { running, stage, stageAt, lastLog } = await chrome.storage.session.get(['running', 'stage', 'stageAt', 'lastLog']);
  const busy = running && Date.now() - (stageAt || 0) < STUCK_MS;

  const showSettings = !settings || document.body.dataset.editing === '1';
  $('mainView').classList.toggle('hidden', showSettings);
  $('settingsView').classList.toggle('hidden', !showSettings);
  renderDetails(busy, stage, lastTest, lastLog);
  if (showSettings) {
    $('firstTime').classList.toggle('hidden', !!settings);
    $('closeSettings').classList.toggle('hidden', !settings);
    return;
  }

  $('name').textContent = settings.label;
  $('refresh').disabled = busy;
  $('refresh').textContent = busy ? 'Refreshing\u2026' : 'Refresh';

  const result = $('result');
  result.innerHTML = '';
  const warning = $('warning');
  warning.classList.add('hidden');

  if (busy) {
    result.append(box('info', `<span class="spin"></span>${esc(stage)}`));
  } else if (lastResult && OUTCOMES[lastResult.outcome]) {
    const o = OUTCOMES[lastResult.outcome](lastResult);
    result.append(box(o.cls, `${esc(o.text)}${o.sub ? `<div class="row2">${esc(o.sub)}</div>` : ''}<div class="row2">${esc(timeOf(lastResult.at))}</div>`));
    if (o.retry) {
      const b = document.createElement('button');
      b.className = 'btn secondary';
      b.textContent = 'Try again';
      b.onclick = refresh;
      result.append(b);
    }
    if (lastResult.duplicateLabel) {
      warning.textContent = `Another Chrome profile also sends as \u201c${lastResult.label}\u201d. Rename one of them in Settings.`;
      warning.classList.remove('hidden');
    }
  } else {
    result.append(box('info', 'Not refreshed yet.'));
  }

}

function renderDetails(busy, stage, lastTest, lastLog) {
  $('testRead').disabled = busy;
  const test = $('testResult');
  test.innerHTML = '';
  if (busy) {
    test.append(box('info', `<span class="spin"></span>${esc(stage)}`));
  } else if (lastTest) {
    test.append(lastTest.figures
      ? box('ok', `Test read worked (${esc(lastTest.figures.method === 'api' ? 'way 1' : 'way 2')}). Nothing was sent.<div class="row2">${esc(figuresLine(lastTest.figures))}</div><div class="row2">${esc(timeOf(lastTest.at))}</div>`)
      : box('err', `Test read failed: ${esc(lastTest.error?.message || 'unknown')}. Nothing was sent.<div class="row2">${esc(timeOf(lastTest.at))}</div>`));
  }
  $('log').textContent = lastLog && lastLog.length ? lastLog.join('\n') : 'No details yet.';
}

function refresh() { chrome.runtime.sendMessage({ type: 'refresh' }); }

$('refresh').onclick = refresh;
$('testRead').onclick = () => chrome.runtime.sendMessage({ type: 'test' });
$('toggleDetails').onclick = () => {
  const hidden = $('details').classList.toggle('hidden');
  $('toggleDetails').textContent = hidden ? 'Show details' : 'Hide details';
};

$('openSettings').onclick = async () => {
  const { settings } = await chrome.storage.local.get('settings');
  $('url').value = settings?.dashboardUrl || '';
  $('key').value = settings?.secretKey || '';
  $('label').value = settings?.label || '';
  $('formMsg').textContent = '';
  document.body.dataset.editing = '1';
  $('mainView').classList.add('hidden');
  $('settingsView').classList.remove('hidden');
  render();
};
$('closeSettings').onclick = () => { document.body.dataset.editing = '0'; $('settingsView').classList.add('hidden'); render(); };

$('save').onclick = () => {
  const msg = $('formMsg');
  const rawUrl = $('url').value.trim().replace(/\/+$/, '');
  const secretKey = $('key').value.trim();
  const label = $('label').value.trim();
  let origin;
  try { origin = new URL(rawUrl).origin; } catch { origin = null; }
  const local = origin && /^http:\/\/localhost(:\d+)?$/.test(origin);
  if (!origin || (!origin.startsWith('https://') && !local)) { msg.textContent = 'The dashboard address must start with https://'; return; }
  if (!secretKey) { msg.textContent = 'Paste the secret key.'; return; }
  if (!label) { msg.textContent = 'Give this account a name.'; return; }
  // Chrome must allow the extension to talk to this one address. This call has to
  // come straight from the click, before anything else waits.
  const pattern = local ? 'http://localhost/*' : `${origin}/*`;
  chrome.permissions.request({ origins: [pattern] }, async (granted) => {
    if (!granted) { msg.textContent = 'Chrome needs your OK to send to this address. Click Save and choose Allow.'; return; }
    await chrome.storage.local.set({ settings: { dashboardUrl: rawUrl, secretKey, label } });
    document.body.dataset.editing = '0';
    $('settingsView').classList.add('hidden');
    render();
  });
};

chrome.storage.onChanged.addListener(() => render());
render();
