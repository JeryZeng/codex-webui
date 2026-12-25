import { canPause, wallTime } from './automation-data.js';

const $ = id => document.getElementById(id);
const localZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

const frequencies = {DAILY:'daily', WEEKLY:'weekly', MONTHLY:'monthly'};
const labels = {once:'Once', daily:'Daily', weekly:'Weekly', weekdays:'Weekdays', monthly:'Monthly'};
function recurrence(task) {
  const rule = task.schedule?.match(/^RRULE:(.+)/m)?.[1];
  if (!rule) return task.schedule?.includes('DTSTART') ? 'once' : null;
  const basic = rule.replace(/;INTERVAL=1(?=;|$)/,'');
  if (basic === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR') return 'weekdays';
  return frequencies[basic.match(/^FREQ=(\w+)$/)?.[1]] || null;
}

function timing(task,t) {
  const zone = task.default_timezone || localZone();
  const frequency = recurrence(task);
  const rule = task.schedule?.match(/^RRULE:(.+)/m)?.[1];
  const days = rule?.match(/^FREQ=DAILY;INTERVAL=(\d+)$/)?.[1];
  const cadence = task.display_schedule || (frequency ? t(labels[frequency]) : days ? t('Every {days} days',{days}) : rule);
  const lines = [cadence];
  if (canPause(task) && task.next_run_time) {
    try {
      const time = wallTime(new Date(task.next_run_time),zone).replace('T',' ') + ' · ' + zone;
      lines.push(t(task.timing_mode === 'condition_watch' ? 'Next check {time}' : 'Next run {time}',{time}));
    } catch { lines.push(task.next_run_time); }
  }
  return lines.filter(Boolean).join('\n');
}

function node(tag,content) {
  const el = document.createElement(tag);
  el.textContent = content;
  return el;
}

export function scheduledTasks(rpc,t,refreshCards) {
  const list = $('scheduleList'), message = $('scheduleMessage'), panel = $('summaryPanel');
  const dialog = $('scheduleDialog'), form = $('scheduleForm'), submit = $('scheduleSubmit');
  const fields = $('scheduleFields'), when = $('scheduleTiming'), replace = $('scheduleReplace');
  const name = $('scheduleTitle'), prompt = $('schedulePrompt'), repeat = $('scheduleRepeat');
  const start = $('scheduleStart'), zone = $('scheduleZone'), error = $('scheduleError');
  const add = $('scheduleNew'), reload = $('scheduleRefresh');
  let request = 0, session = 0, operation, task, saving = false;

  function row(entry) {
    const active = canPause(entry), paused = entry.schedule_status === 'paused' && entry.is_enabled === false;
    const finished = ['completed','finished'].includes(entry.schedule_status);
    const status = active ? 'Task enabled' : paused ? 'Task paused' : finished ? 'Task completed' : 'Status unknown';
    const card = document.createElement('article');
    const title = node('strong',entry.title || t('Scheduled task'));
    title.dataset.i18nIgnore = '';
    const badge = node('span',t(status));
    badge.className = active ? 'enabled' : '';
    const schedule = node('p',timing(entry,t));
    schedule.dataset.i18nIgnore = '';
    const actions = document.createElement('div');
    card.append(title,badge,schedule,actions);
    function action(label,mode) {
      const button = node('button',t(label));
      button.onclick = event => { if (event.isTrusted) void open(mode,entry); };
      actions.append(button);
    }
    if (entry.updated_at && (active || paused)) {
      action('Edit','edit');
      action(active ? 'Pause task' : 'Resume task',active ? 'pause' : 'resume');
    }
    return card;
  }

  async function refresh() {
    if (panel.hidden) return;
    const ticket = ++request;
    reload.disabled = add.disabled = true;
    message.textContent = t('Loading scheduled tasks…');
    try {
      const {tasks,partial} = await rpc('host/automation/list',{});
      if (ticket !== request) return;
      list.replaceChildren(...tasks.map(row));
      message.textContent = partial ? t('Only some tasks are available.') : tasks.length ? '' : t('No scheduled tasks');
      add.disabled = false;
    } catch (e) {
      if (ticket !== request) return;
      list.replaceChildren();
      message.textContent = t(e.message === 'RPC method is not available to browser clients'
        ? 'Restart the WebUI backend in this environment to manage scheduled tasks.'
        : 'Scheduled tasks unavailable. Check the account and refresh.');
    } finally {
      if (ticket === request) reload.disabled = false;
    }
  }

  function showTiming() {
    when.hidden = when.disabled = !replace.checked;
    if (!when.hidden && !$('scheduleZones').childElementCount) {
      for (const value of Intl.supportedValuesOf?.('timeZone') || []) $('scheduleZones').append(new Option(value,value));
    }
  }

  async function open(mode,entry) {
    if (dialog.open || saving) return;
    const ticket = ++session;
    operation = mode;
    task = entry;
    form.reset();
    error.textContent = '';
    const editing = mode === 'edit', creating = mode === 'create';
    const titles = {create:'New scheduled task',edit:'Edit scheduled task',pause:'Pause scheduled task?',resume:'Resume scheduled task?'};
    const actions = {create:'Create cloud task',edit:'Save',pause:'Confirm pause',resume:'Confirm resume'};
    const notices = {
      create:'This task runs in the cloud using the current account. It cannot access local files or this chat.',
      pause:'Future runs will be paused. A run already in progress can continue.',
      resume:'Future runs will follow the saved schedule.',
    };
    $('scheduleHeading').textContent = t(titles[mode]);
    $('scheduleNotice').textContent = editing ? t('Loading scheduled tasks…') : t(notices[mode]);
    $('scheduleTarget').textContent = creating || editing ? '' : entry.title;
    submit.textContent = t(actions[mode]);
    submit.disabled = editing;
    fields.hidden = fields.disabled = !creating;
    $('scheduleChange').hidden = !editing;
    replace.checked = creating;
    showTiming();
    dialog.showModal();
    if (!creating && !editing) return;
    try {
      if (editing) {
        const detail = await rpc('host/automation/details',{id:entry.id});
        if (ticket !== session || !dialog.open) return;
        if (typeof detail.prompt !== 'string') throw new Error();
        task = detail;
        name.value = detail.title;
        prompt.value = detail.prompt;
        $('scheduleNotice').textContent = timing(detail,t) || detail.schedule;
      }
      zone.value = task?.default_timezone || localZone();
      const next = Date.parse(task?.next_run_time);
      start.value = wallTime(new Date(next > Date.now() ? next : Date.now()+3600000),zone.value);
      repeat.value = task ? recurrence(task) || '' : 'once';
      fields.hidden = fields.disabled = submit.disabled = false;
      name.focus();
    } catch {
      if (ticket === session) error.textContent = t('Unable to load task details. Refresh and try again.');
    }
  }

  function changes() {
    const params = {confirmed:true};
    if (task) Object.assign(params,{id:task.id,updatedAt:task.updated_at});
    if (operation === 'pause' || operation === 'resume') return {...params,enabled:operation === 'resume'};
    if (!name.value.trim() || !prompt.value.trim()) throw new Error('Enter a title and instructions.');
    if (!task || name.value !== task.title) params.title = name.value.trim();
    if (!task || prompt.value !== task.prompt) params.prompt = prompt.value.trim();
    if (replace.checked) {
      const timezone = zone.value.trim();
      try {
        if (start.value <= wallTime(new Date(),timezone)) throw new Error();
      } catch { throw new Error('Choose a future time and a valid time zone.'); }
      params.timing = {repeat:repeat.value, start:start.value, zone:timezone};
    }
    return params;
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (!event.isTrusted || !dialog.open || submit.disabled || saving) return;
    let params;
    try { params = changes(); }
    catch (e) { error.textContent = t(e.message); return; }
    if (operation === 'edit' && !params.title && !params.prompt && !params.timing) return dialog.close();
    const ticket = session;
    saving = submit.disabled = $('scheduleCancel').disabled = true;
    form.setAttribute('aria-busy','true');
    const label = submit.textContent;
    submit.textContent = t('Saving…');
    form.inert = true;
    error.textContent = '';
    try {
      const result = await rpc(task ? 'host/automation/update' : 'host/automation/create',params);
      if (ticket !== session) return;
      if (!result?.id) throw new Error();
      dialog.close();
      refreshCards();
    } catch (e) {
      if (ticket !== session) return;
      error.textContent = t(e.message === 'Scheduled task changed' ? 'The task changed. Reopen it before saving.'
        : 'Could not verify this change. Check the list before retrying.');
    } finally {
      saving = submit.disabled = $('scheduleCancel').disabled = false;
      submit.textContent = label;
      form.inert = false;
      form.removeAttribute('aria-busy');
      void refresh();
    }
  };
  dialog.oncancel = event => { if (saving) event.preventDefault(); };
  dialog.onclose = () => {
    if (dialog.open) return;
    session++;
    task = null;
    form.reset();
    $('scheduleTarget').textContent = $('scheduleNotice').textContent = '';
  };
  dialog.addEventListener('keydown',event=>event.stopPropagation());
  replace.onchange = showTiming;
  $('scheduleCancel').onclick = () => dialog.close();
  add.onclick = () => open('create');
  reload.onclick = refresh;
  function reset() {
    request++;
    session++;
    if (dialog.open) dialog.close();
    list.replaceChildren();
    message.textContent = '';
    add.disabled = true;
    if (!panel.hidden) void refresh();
  }
  new MutationObserver(reset).observe(panel,{attributes:true,attributeFilter:['hidden']});
  return {refresh,reset};
}
