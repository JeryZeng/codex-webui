// Only use structured tool results, never a schedule or status invented in
// assistant prose. Both app-server result envelopes occur in saved threads.
export const isAutomationId = id => typeof id === 'string' && /^(?:Automation_)?[a-f0-9]{32}$/i.test(id);

export function automationResults(result) {
  const outer = result?.structuredContent;
  const data = outer?.structuredContent ?? outer;
  if (!data || result.isError || outer.isError || data.success === false) return [];
  const entries = data.automation ? [data.automation] : data.automations;
  return Array.isArray(entries) ? entries.filter(entry => isAutomationId(entry?.id)) : [];
}

export function recordedAutomations(item) {
  if (item?.type !== 'mcpToolCall' || item.server !== 'codex_apps' ||
      !/^automations\.(create|update|peek)$/.test(item.tool) || item.status !== 'completed') return [];
  return automationResults(item.result);
}

export function canPause(task) {
  return task?.is_enabled === true && task.schedule_status === 'active';
}

// Shared representation for datetime-local inputs and server validation.
export function wallTime(date, zone) {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone:zone, year:'numeric', month:'2-digit', day:'2-digit',
    hour:'2-digit', minute:'2-digit', hourCycle:'h23',
  });
  const parts = Object.fromEntries(formatter.formatToParts(date).map(({type,value})=>[type,value]));
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}`;
}

export function automationLines(task, t, live) {
  const title = typeof task?.title === 'string' && task.title.trim() || t('Scheduled task');
  const meta = [t('Scheduled task')];
  if (!task) meta[0] = t('Details unavailable');
  else if (task.schedule_status === 'paused') meta.push(t(live ? 'Task paused' : 'Paused at the time'));
  else if (canPause(task)) meta.push(t(live ? 'Task enabled' : 'Enabled at the time'));
  else if (['finished','completed'].includes(task.schedule_status)) meta.push(t('Task completed'));
  const timing = [];
  const days = typeof task?.schedule === 'string' && task.schedule.match(/^RRULE:FREQ=DAILY;INTERVAL=([1-9]\d*)$/m)?.[1];
  if (typeof task?.display_schedule === 'string' && task.display_schedule) timing.push(task.display_schedule);
  else if (days) timing.push(days === '1' ? t('Daily') : t('Every {days} days', {days}));
  const next = /^(\d{4}-\d\d-\d\d)T(\d\d:\d\d)(?::\d\d(?:\.\d+)?)?(Z|[+-]\d\d:\d\d)$/.exec(task?.next_run_time);
  if (next && canPause(task)) {
    const time = next[1] + ' ' + next[2] + ' UTC' + (next[3] === 'Z' ? '' : next[3]);
    timing.push(t(live ? 'Next run {time}' : 'Scheduled for {time}', {time}));
  }
  return [meta.join(' · '), title, timing.join(' · ')].filter(Boolean);
}
