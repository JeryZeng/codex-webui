import { historyInterval, listInterval, remoteRuntime } from './polling.js';
import { listPoller } from './list-revisions.js';
import { historyCache, applyHistoryUpdate } from './history-view.js';
import { sharedModels } from './model-preferences.js';
import { installVoice } from './voice.js';
import { scheduledTasks } from './scheduled-tasks.js';
import { automationCards } from './automation-cards.js';
import { installRecentChats } from './recent-chats.js';
import { runtime, windows, chatEnvironments, endpoint, preferences, pushThread, pushRoute, installRuntimeMenu, restoreRuntime, switchRuntime } from './runtime.js';
const apiFetch = (path,init) => fetch(endpoint(path),init);
import { commandSuggestions, submittedCommand, collaborationSettings, agentPath, loadAgentThreads } from './slash-commands.js';
import { imageButton, isImageFile, maxImageBytes, readImage, userInputParts, voiceInputText } from './user-attachments.js';
import { completionSound } from './completion-sound.js';
import { notificationText } from './notification-text.js';
import { composerDrafts } from './composer-drafts.js';
import { renderDiagrams } from './diagrams.js';
import { paintMessage, resetQuote } from './selection-quote.js';
import { installPanelResize } from './mobile-panel.js';
import { installSidebarSwipe } from './sidebar-swipe.js';
import { messageActions } from './message-actions.js';
import { messageQueue } from './message-queue.js';
import { questionForm, asyncQuestions, parseQuestionReply, renderQuestionReply, formatQuestionReply } from "./question-form.js";
import { attachPromptHighlight } from "./prompt-highlight.js";
import { DEFAULT_TURN_PAGE_SIZE, applyComposerSuggestion, createLatestRequestGate, filterAppModels, formatMessageTime, getComposerAutocomplete, resolveComposerPlaceholder, selectModelState, workingHeading } from './ui-core.js';
import { agentMessageText, copyAssistantText, localDownloadUrl, renderAssistantMarkdown, renderFileMarkdown, renderItemImages } from './rendering.js';
import { codexIcon, hydrateCodexIcons } from './codex-icons.js';
import { codexInterfaceMark } from './codex-brand.js';
import { createDomI18n, createI18n } from './i18n.js';
import { buildApprovalModel, createReviewPreferences, parseUnifiedDiff, permissionRows, splitDiffHunk, summarizeActivity, unifiedDiffFromFileChanges } from './codex-surfaces.js';
import { browserSandboxFor, normalizeBrowserUrl } from './browser-panel.js';
import { NO_ACTIVE_TURN, THREAD_NOT_FOUND, bridgeErrorCode, createBridgeError, threadInputErrorMessage } from './bridge-errors.js';
import { beginPending, endPending, reducedMotion, revealScene } from './ui-motion.js';
import lottie from 'lottie-web/build/player/lottie_light.js';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
globalThis.__renderAssistantMarkdown = renderAssistantMarkdown;
const $ = (s) => document.querySelector(s);
const previews = historyCache(runtime);
const processes = new Map();
let historyTransport, historyBase;
function historyEnabled(){
  return state.config?.proxyHistory || (historyTransport && historyTransport===(state.transport==='ws'?state.ws:state.events));
}
async function readHistory(params){
  if (params.op==='detail' || scopedConnection()) params={...params,lazyCommands:true};
  const method='host/thread/history';
  if(!state.config.proxyHistory || state.transport==='sse')return rpc(method,params);
  const message=await postBridge('/api/rpc',{id:state.rpcId++,method,params});
  if(message.type!=='rpc/result')throw createBridgeError(message.error,message.code);
  return message.result;
}
const i18n=globalThis.__codexWebuiI18n||createI18n();
globalThis.__codexWebuiI18n=i18n;
globalThis.__codexWebuiDomI18n=globalThis.__codexWebuiDomI18n||createDomI18n(i18n);
const t=(message,values)=>i18n.t(message,values);
const state = { ws:null, events:null, transport:'connecting', wsFallbackTimer:null, rpcId:1, pending:new Map(), threads:[], active:null, models:[], selectedModel:'', workspaceContext:null, projectless:false, composerMode:'local', planMode:false, permissionMode:preferences.getItem('codex-webui-permission-mode')||'default', permissionProfiles:[], permissionVisibility:{autoReview:true,fullAccess:preferences.getItem('codex-webui-permission-full-access')!=='false'}, goalMode:false, backgroundAgentsVisible:false, cloudStartingState:null, placeholderText:null, composerMentions:[], turnWindow:null, tokenUsage:new Map(), items:new Map(), turns:new Map(), activities:new Map(), activityItems:new Map(), sideTasks:new Map(), dividers:new Map(), changes:new Map(), requestCards:new Map(), motion:new Map(), turnDiffs:new Map(), activeReview:null, account:null, connected:false, config:{home:'',defaultCwd:'',projectless:false} };
let folderBrowse={path:'~',parent:null,selected:null};
const reviewPreferences=createReviewPreferences(JSON.parse(preferences.getItem('codex-webui-review-preferences')||'{}'));
let reviewPatchState='undo';
let sidePanelReturnFocus=null,summaryPanelReturnFocus=null,imageViewerReturnFocus=null;
let bottomPanelLastView=null;
let pendingFullAccessAction='select';
let settingsMobileLayout=matchMedia('(max-width:480px)').matches;
const createTerminalState=(hostId,panelId)=>({hostId,panelId,term:null,fit:null,ws:null,resizeObserver:null,reconnectTimer:null});
const terminalStates={bottom:createTerminalState('terminalHost','bottomPanel'),side:createTerminalState('sideTerminalHost','sidePanel')};
const browserState={history:[],index:-1,loadTimer:null,loadRequest:0};
const accountRequestGate=createLatestRequestGate();
const accountUsageRequestGate=createLatestRequestGate();
let accountUsage=null;
let accountUsageRefreshTimer;
const workspaceContextRequestGate=createLatestRequestGate();
const permissionProfileRequestGate=createLatestRequestGate();
const threadNavigationRequestGate=createLatestRequestGate();
const autocompleteState={match:null,items:[],selected:0,requestId:0,message:''};
const ACTIVE_THREAD_STORAGE_KEY='codex-webui-active-thread';
const SIDEBAR_PROJECT_EXPANSION_KEY='codex-webui-sidebar-project-expansion';
const sidebarActiveTurns=new Map();
let recentChats;
const sidebarProjectExpansion=(()=>{try{return JSON.parse(preferences.getItem(SIDEBAR_PROJECT_EXPANSION_KEY)||'{}')}catch{return{}}})();
let latestStream;
function historyDelay(running = false) {
  const streaming = latestStream && latestStream.threadId === state.active?.id &&
    latestStream.turnId === activeTurnId() && performance.now() - latestStream.at < 3000;
  return historyInterval(runtime,running,streaming,document.hidden);
}
let activeThreadSyncTimer=null,activeThreadSyncGeneration=0,activeThreadSyncPromise=null,activeThreadSyncPromiseGeneration=-1,activeThreadSyncSignature='',threadListTimer=null,threadListInFlight=false,threadListSignature='';

const icons = {
  chevron:codexIcon('chevronRight','activity-chevron'),
  terminal:codexIcon('terminal'),
  file:codexIcon('file'),
  search:codexIcon('search'),
  tool:codexIcon('wrench'),
  check:codexIcon('check'),
};
hydrateCodexIcons();
$('#emptyCodexMark').innerHTML=codexInterfaceMark('empty-codex-mark');

const WS_CONNECT_TIMEOUT_MS=5000;
function transportSwitchError(){const error=new Error('Bridge transport changed');error.silentTransportSwitch=true;return error}
function clearWsFallbackTimer(){clearTimeout(state.wsFallbackTimer);state.wsFallbackTimer=null}
function rejectWebSocketPending(){for(const pending of state.pending.values())pending.reject(transportSwitchError());state.pending.clear()}
async function postBridge(path,payload){const response=await apiFetch(path,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),cache:'no-store'}),data=await response.json().catch(()=>({}));if(!response.ok)throw createBridgeError(data.error||'Codex bridge request failed',data.code);return data}
// A subscription belongs to one transport. Older gateways ignore this
// feature entirely and keep their original notification behavior.
let watchSocket, watchId, watchSequence=0, lastWatch, watchQueued=false;
let visibleCommands = new Set();
function scopedConnection(){
  return state.transport==='ws' ? !!state.ws && watchSocket===state.ws : !!watchId;
}
function scheduleWatch(){
  if(watchQueued)return;
  watchQueued=true;
  queueMicrotask(()=>{
    watchQueued=false;
    const threadId=document.hidden ? null : state.active?.id || null;
    const commands=[], visible=new Set(), loads=[];
    if(threadId)for(const row of document.querySelectorAll('#conversation .activity-items.open .activity-item.expanded[data-command]')){
      if(row.hidden || !row.getClientRects().length)continue;
      const turnId=row.closest('[data-turn-id]')?.dataset.turnId;
      const item=state.activityItems.get(turnId)?.get(row.dataset.itemId);
      if(item?.type!=='commandExecution')continue;
      visible.add(row);
      const active=summarizeActivity(item).active;
      if(active)commands.push([turnId,item.id]);
      if(item.deferredOutput || (active && row.hasAttribute('data-lazy-command') && scopedConnection() && !visibleCommands.has(row)))
        loads.push([row,item]);
    }
    visibleCommands=visible;
    const payload={type:'watch',threadId,commands};
    const key=JSON.stringify(payload);
    if(scopedConnection() && key!==lastWatch){
      if(state.transport==='ws' && state.ws.readyState===WebSocket.OPEN){
        try{state.ws.send(key);lastWatch=key}catch{fallbackToSse(state.ws)}
      }else if(state.transport==='sse'){
        lastWatch=key;
        postBridge('/api/rpc',{...payload,watchId,sequence:++watchSequence})
          .catch(()=>{if(lastWatch===key)lastWatch=null});
      }
    }
    for(const [row,item] of loads)void loadCommandOutput(row,item);
  });
}
function connectSse(){
  if(state.events)return;
  state.transport='sse';state.connected=false;setStatus('connecting','Connecting to Codex');syncTurnWorkingIndicator();
  const events=new EventSource(endpoint('/api/events'));state.events=events;
  events.onmessage=event=>{try{handle(JSON.parse(event.data))}catch{}};
  events.onerror=()=>{
    if(state.events!==events)return;
    state.connected=false;setStatus('connecting','Connecting to Codex');
    if(runtime && runtime!=='wsl' && !windows && events.readyState===EventSource.CLOSED){
      setTimeout(()=>{if(state.events===events){state.events=null;connectSse()}},5000);
    }
  };
}
function fallbackToSse(ws){
  if(state.transport==='sse'||(ws&&state.ws!==ws))return;
  clearWsFallbackTimer();rejectWebSocketPending();state.connected=false;voice.leave();
  if(ws){ws.onopen=ws.onmessage=ws.onerror=ws.onclose=null;try{ws.close()}catch{}}
  state.ws=null;connectSse();
}
function connect(bridge){
  if(state.transport==='sse'||state.ws)return;
  const proto=location.protocol==='https:'?'wss:':'ws:';
  let ws;
  try{ws=bridge?.socket??new WebSocket(`${proto}//${location.host}${endpoint("/ws")}`)}catch{fallbackToSse();return}
  state.transport='ws';state.ws=ws;
  const fallback=()=>fallbackToSse(ws);
  state.wsFallbackTimer=setTimeout(fallback,WS_CONNECT_TIMEOUT_MS);
  ws.onopen=()=>{if(state.ws===ws)setStatus('connecting','Connecting to Codex')};
  // Keep notifications in wire order while a large history reply is decoding.
  let incoming=Promise.resolve();
  ws.onmessage=({data})=>{
    incoming=incoming.then(async()=>{
      if(state.ws!==ws)return;
      const raw=typeof data==='string' ? data :
        await new Response(data.stream().pipeThrough(new DecompressionStream('gzip'))).text();
      if(state.ws!==ws)return;
      const message=JSON.parse(raw);
      clearWsFallbackTimer();
      handle(message);
    }).catch(fallback);
  };
  ws.onerror=fallback;ws.onclose=fallback;
  if(ws.readyState>=WebSocket.CLOSING){fallback();return}
  for(const event of bridge?.pending??[])ws.onmessage?.(event);
}
const pollThreads = listPoller();
function readSidebar() {
  return pollThreads(revision => rpc('thread/list',{limit:50,sortKey:'recency_at',sortDirection:'desc'},revision));
}
function rpc(method,params={},listRevision){
  const id=state.rpcId++;
  if(state.transport==='sse')return postBridge('/api/rpc',{id,method,params,listRevision}).then(message=>{if(message.type!=='rpc/result')throw createBridgeError(message.error||'Codex bridge request failed',message.code);return message.result});
  if(state.ws?.readyState===WebSocket.OPEN){
    const compress=typeof DecompressionStream==='function';
    try{
      state.ws.send(JSON.stringify({type:'rpc',id,method,params,listRevision,acceptEncoding:compress?'gzip':undefined}));
      return new Promise((resolve,reject)=>state.pending.set(id,{resolve,reject}));
    }catch{fallbackToSse(state.ws)}
  }
  return Promise.reject(transportSwitchError());
}
function respondToCodex(requestId,result,error,requestKey){
  if(requestKey)return postBridge('/api/codex/respond',{requestId,result,error,requestKey});
  if(state.transport==='sse')return postBridge('/api/codex/respond',{requestId,result,error});
  if(state.ws?.readyState===WebSocket.OPEN){try{state.ws.send(JSON.stringify(error?{type:'codex/error',requestId,error}:{type:'codex/response',requestId,result}));return Promise.resolve()}catch{fallbackToSse(state.ws);return Promise.reject(transportSwitchError())}}
  return Promise.reject(transportSwitchError());
}
function handle(message){
  if(message.type==='model/preferences'){modelPrefs.receive(message);return}
  if(message.type==='bridge/status'){
    if(message.traffic)state.trafficSocket=state.ws;
    if(message.scopedEvents){
      watchSocket=state.ws;
      watchId=message.watchId;
      lastWatch=null;
      visibleCommands.clear();
      scheduleWatch();
    }
    if($('#settingsDialog')?.open && $('#settingsContent').dataset.page==='general-settings')
      queueMicrotask(showTransferStats);
    if(message.status!=='disconnected')historyTransport=message.historyView ? (state.transport==='ws'?state.ws:state.events) : null;
    if(Array.isArray(message.requests))restoreRequests(message.requests);
    if(message.status==='disconnected'){voice.leave();restoreRequests([])}
    if(message.status==='connected'){const shouldLoad=!state.connected;state.connected=true;setStatus('connected','Codex connected');if(shouldLoad){if(state.active)scheduleActiveThreadSync(0);schedules.refresh();syncTurnWorkingIndicator();loadInitial().finally(()=>{if(state.connected)mobileState('ready')});requestTaskNotifyPermission()}}
    else{state.connected=false;setStatus('connecting','Connecting to Codex');syncTurnWorkingIndicator()}
    return;
  }
  if(message.type==='rpc/result'||message.type==='rpc/error'){
    const p=state.pending.get(message.id);if(!p)return;state.pending.delete(message.id);
    message.type==='rpc/result'?p.resolve(message.result):p.reject(createBridgeError(message.error,message.code));return;
  }
  if(message.type==='codex/notification') onNotification(message.payload.method,message.payload.params||{});
  if(message.type==='codex/request') onServerRequest(message.payload);
}
function setStatus(kind,text){
  if(kind!=='connected')mobileState('offline');
  const hint=$('#bridgeStatus');
  if(kind==='connecting'){
    if(hint.getAttribute('aria-busy')!=='true')beginPending(hint);
  }else endPending(hint);
  hint.textContent=kind==='connected'?'':t(text||kind);
  $('#statusDot').className='status-dot'+(kind==='connected'?' connected':kind==='error'?' error':'');
  $('#statusText').textContent=t(text||kind);
}
async function loadInitial(refreshAccount=false){
  loadAccount(refreshAccount);
  if(state.active)queue.refresh();
  const restore = !state.active ? restoreLastThread() : null;
  const list=$('#threadList'),modelButton=$('#modelButton');
  const finishList=beginPending(list),finishModels=beginPending(modelButton);
  if(!state.models.length)$('#modelLabel').textContent=t('Loading models…');
  try{
    await Promise.all([
      restore,
      readSidebar().then(result=>{
        applyThreadSummaries(result.data||[]);
        scheduleThreadListRefresh();
      }).catch(error=>{
        const placeholder=list.querySelector('.startup-pending');
        if(placeholder&&!error?.silentTransportSwitch){placeholder.classList.remove('startup-pending');placeholder.textContent=t('Could not load chats')}
        throw error;
      }).finally(finishList),
      rpc('model/list',{limit:200}).then(result=>{
        state.models=filterAppModels(result.data||[]);
        renderModels();
      }).finally(()=>{finishModels();if(!state.models.length)syncModelLabel()}),
      loadPermissionProfiles()
    ]);
  }catch(e){if(!e?.silentTransportSwitch)toast(e.message);}
}
async function loadAccount(refresh=false){
  const requestId=accountRequestGate.next();
  accountUsageRequestGate.next();
  clearTimeout(accountUsageRefreshTimer);
  accountUsage=null;
  renderAccountUsage();
  try{const response=await apiFetch(`/api/account${refresh?'?refresh=1':''}`,{cache:'no-store'}),account=await response.json();if(!response.ok)throw new Error(account.error||'Cannot load account');if(!accountRequestGate.isCurrent(requestId))return;renderAccount(account);loadAccountUsage()}catch{if(accountRequestGate.isCurrent(requestId))renderAccount({displayName:null,avatarUrl:null,planType:null,initials:'?'})}
}
// A remote Codex can report an unknown profile and still return real limits.
// Keep profile and permission features gated separately from the quota read.
function canReadAccountUsage(){
  return state.account?.type==='chatgpt'||state.account?.type==='unknown';
}
async function loadAccountUsage(){
  if(!state.connected||!canReadAccountUsage())return;
  clearTimeout(accountUsageRefreshTimer);
  const requestId=accountUsageRequestGate.next();
  try{
    const usage=await rpc('account/rateLimits/read');
    if(!accountUsageRequestGate.isCurrent(requestId)||!canReadAccountUsage())return;
    accountUsage=usage?.rateLimitsByLimitId?.codex??usage?.rateLimits;
    renderAccountUsage();
  }catch{/* Usage may be unavailable for this account or app-server version. */}
  finally{if(accountUsageRequestGate.isCurrent(requestId))scheduleAccountUsageRefresh(30000)}
}
// Other clients can spend the same quota without emitting a local notification.
function scheduleAccountUsageRefresh(delay=500){
  clearTimeout(accountUsageRefreshTimer);
  if(!document.hidden&&state.connected&&canReadAccountUsage())
    accountUsageRefreshTimer=setTimeout(loadAccountUsage,delay);
}
function updateAccountUsage(limits){
  if(!canReadAccountUsage()||(limits?.limitId&&limits.limitId!=='codex'))return;
  const week=[limits?.primary,limits?.secondary].find(item=>item?.windowDurationMins===10080);
  if(!Number.isFinite(week?.usedPercent)){
    scheduleAccountUsageRefresh();
    return;
  }
  // An earlier /status read must not replace a newer push with its stale result.
  accountUsageRequestGate.next();
  accountUsage=limits;
  renderAccountUsage();
  scheduleAccountUsageRefresh(30000);
}
const weekly=$('#composerWeekly'), weeklyDetails=$('#weeklyDetails');
let weeklyPinned=false,weeklyResetAt=0,weeklyResetLabel='',weeklyCountdownTimer;
function updateWeeklyCountdown(){
  clearTimeout(weeklyCountdownTimer);
  if(weeklyDetails.hidden||document.hidden)return;
  const lines=[weekly.getAttribute('aria-label')];
  if(weeklyResetAt){
    lines.push(weeklyResetLabel);
    const ms=weeklyResetAt-Date.now();
    const minutes=Math.floor(ms/60000);
    const days=Math.floor(minutes/1440),hours=Math.floor(minutes/60)%24;
    if(ms>0){
      const duration=[
        days>0&&t('{n}d',{n:days}),
        hours>0&&t('{n}h',{n:hours}),
        minutes%60>0&&t('{n}m',{n:minutes%60}),
        minutes===0&&t('{n}s',{n:Math.ceil(ms/1000)}),
      ].filter(Boolean).join(' ');
      lines.push(t('Resets in {duration}',{duration}));
      const delay=minutes>0 ? ms%60000+1 : (ms%1000||1000);
      weeklyCountdownTimer=setTimeout(()=>{
        if(Date.now()>=weeklyResetAt)scheduleAccountUsageRefresh(0);
        updateWeeklyCountdown();
      },delay);
    }else lines.push(t('Waiting for quota update'));
  }
  weeklyDetails.textContent=lines.join('\n');
}
function showWeeklyDetails(open,pinned=false){
  weeklyPinned=pinned;
  weeklyDetails.hidden=!open;
  weekly.setAttribute('aria-expanded',String(open));
  updateWeeklyCountdown();
}
weekly.addEventListener('pointerenter',event=>{
  if(event.pointerType==='mouse'&&!weeklyPinned)showWeeklyDetails(true);
});
weekly.addEventListener('pointerleave',()=>{
  if(!weeklyPinned)showWeeklyDetails(false);
});
weekly.addEventListener('click',()=>showWeeklyDetails(!weeklyPinned,!weeklyPinned));
weekly.addEventListener('blur',()=>showWeeklyDetails(false));
document.addEventListener('pointerdown',event=>{
  if(!weeklyDetails.hidden&&!weekly.contains(event.target))showWeeklyDetails(false);
},true);
document.addEventListener('keydown',event=>{
  if(event.key==='Escape'&&!weeklyDetails.hidden){
    showWeeklyDetails(false);
    event.preventDefault();
  }
});
function renderAccountUsage(){
  const usage=$('#sidebarUsage');
  const windows=canReadAccountUsage()?[accountUsage?.primary,accountUsage?.secondary]:[];
  const limits=[];
  for(const row of usage.children){
    const window=windows.find(item=>item?.windowDurationMins===Number(row.dataset.duration));
    row.hidden=!Number.isFinite(window?.usedPercent);
    const isWeekly=row.dataset.duration==='10080';
    if(isWeekly){
      weekly.parentElement.hidden=row.hidden;
      if(row.hidden)showWeeklyDetails(false);
    }
    if(row.hidden)continue;
    const remaining=Math.max(0,Math.min(100,100-window.usedPercent));
    const value=new Intl.NumberFormat(document.documentElement.lang,{style:'percent',maximumFractionDigits:1}).format(remaining/100);
    row.querySelector('.sidebar-usage-value').textContent=value;
    const label=t('{window}: {percent} remaining',{window:t(row.dataset.label),percent:value});
    // Codex reports reset times in Unix seconds. Use the device's local clock.
    const resetAt=Number.isFinite(window.resetsAt)&&window.resetsAt>0 ? new Date(window.resetsAt*1000) : null;
    const time=resetAt&&Number.isFinite(resetAt.getTime())?formatMessageTime(resetAt,new Date(),t('Yesterday')):null;
    const reset=time?t('Resets at {time}',{time:time.full.slice(0,-3)}):'';
    row.title=reset?label+'\n'+reset:label;
    limits.push(row.title);
    if(isWeekly){
      weekly.querySelector('.weekly-label').textContent=value;
      weekly.style.setProperty('--weekly-percent',remaining);
      const detail=t('Weekly: {percent} left',{percent:value});
      weekly.setAttribute('aria-label',detail);
      weeklyResetAt=time?resetAt.getTime():0;
      weeklyResetLabel=reset;
      if(weeklyDetails.hidden)weeklyDetails.textContent='';
      updateWeeklyCountdown();
    }
  }
  usage.hidden=!limits.length;
  const status=$('#statusLimits');
  if(status)status.textContent=limits.length?'\n\n'+limits.join('\n\n'):'';
}
function renderAccount(account){
  state.account=account;
  const displayName=account?.displayName?.trim()||t('Settings'),initials=account?.initials?.trim()||'?',type=account?.type||'unknown',plan=account?.planType?`${account.planType.charAt(0).toUpperCase()}${account.planType.slice(1)} plan`:type==='apiKey'?t('API key mode'):type==='amazonBedrock'?'Amazon Bedrock':'';
  const profileMenuAvailable=type==='chatgpt';
  $('#accountName').textContent=displayName;$('#accountMenuName').textContent=displayName;$('#settingsAccountName').textContent=displayName;$('#accountFooterMeta').textContent='';$('#accountMenuSubtitle').textContent=plan;$('#settingsAccountMeta').textContent=plan||t('Codex account');
  $('#accountButton').setAttribute('aria-label',profileMenuAvailable?'Open profile menu':'Open settings');
  const avatarUrl=profileMenuAvailable&&typeof account?.avatarUrl==='string'&&account.avatarUrl.startsWith('/api/account/avatar')?endpoint(account.avatarUrl):'',profileAvatars=[$('#accountMenuAvatar'),$('#settingsAccountAvatar')],footerAvatar=$('#accountAvatar'),profileAvatarClass=avatar=>`account-avatar${avatar.id==='accountMenuAvatar'?' account-menu-avatar':''}`;for(const avatar of profileAvatars){avatar.dataset.imageUrl=avatarUrl;avatar.className=`${profileAvatarClass(avatar)} account-initials`;avatar.textContent=initials}
  if(profileMenuAvailable){footerAvatar.dataset.imageUrl=avatarUrl;footerAvatar.className='account-avatar account-initials';footerAvatar.textContent=initials;profileAvatars.unshift(footerAvatar)}else{footerAvatar.dataset.imageUrl='';footerAvatar.className='account-avatar account-settings-icon';footerAvatar.innerHTML=codexIcon('wrench')}
  if(avatarUrl){const image=new Image;image.alt='';image.src=`${avatarUrl}?v=${Date.now()}`;image.onload=()=>{for(const avatar of profileAvatars){if(avatar.dataset.imageUrl!==avatarUrl)continue;avatar.className=profileAvatarClass(avatar);avatar.replaceChildren(image.cloneNode())}};image.onerror=()=>{for(const avatar of profileAvatars){if(avatar.dataset.imageUrl!==avatarUrl)continue;avatar.className=`${profileAvatarClass(avatar)} account-initials`;avatar.textContent=initials}}}
  if(!profileMenuAvailable)toggleAccountMenu(false);
  const apiMode=!profileMenuAvailable;$('#accountProfile').hidden=apiMode;$('#accountUsage').hidden=apiMode;$('#accountLogout').hidden=apiMode;
  const accountSettingsPage=$('[data-settings-page="profile"]');if(accountSettingsPage){accountSettingsPage.dataset.settingsAvailable=String(!apiMode);if(apiMode&&accountSettingsPage.classList.contains('active'))setSettingsPage('general-settings');filterSettingsNavigation($('#settingsSearch')?.value||'')}
  syncPermissionSettings();syncPermissionControl();
}
function toggleAccountMenu(force){const menu=$('#accountMenu'),open=force??menu.hidden;menu.hidden=!open;$('#accountButton').setAttribute('aria-expanded',String(open))}
const settingsPageAliases={general:'general-settings',account:'profile',keyboard:'keyboard-shortcuts'};
const settingsPages={
  'general-settings':{title:'General'},appearance:{title:'Appearance',rows:[['Theme','System'],['Language','System default'],['Interface scale','Default']]},agent:{title:'Configuration'},profile:{title:'Profile'},'keyboard-shortcuts':{title:'Keyboard shortcuts'},
  'plugins-settings':{title:'Plugins',rows:[['Installed plugins','None'],['Plugin sources','Not configured']]},'skills-settings':{title:'Skills',rows:[['Installed skills','Not configured']]},'browser-use':{title:'Browser',rows:[['Browser access','Not configured'],['Network access','Inherited from permissions']]},'computer-use':{title:'Computer use',rows:[['Computer use','Not configured']]},
  connections:{title:'Connections',rows:[['Connected services','None']]},'cloud-settings':{title:'Cloud preferences',rows:[['Diff view','Unified'],['Branch format','Default']]},'cloud-environments':{title:'Cloud environments',rows:[['Environments','None']]},'code-review':{title:'Code review',rows:[['Review instructions','Not configured']]},'git-settings':{title:'Git',rows:[['Git integration','System default']]},'hooks-settings':{title:'Hooks',rows:[['Configured hooks','None']]},worktrees:{title:'Worktrees',rows:[['Worktree behavior','Default']]},'data-controls':{title:'Archived chats',rows:[['Archived chats','None']]},
};
function normalizeSettingsPage(page='general-settings'){const candidate=settingsPageAliases[page]||page;return settingsPages[candidate]?candidate:'general-settings'}
function settingsRoutePage(pathname=location.pathname){const match=pathname.match(/^\/settings(?:\/([^/]+))?\/?$/);return match?normalizeSettingsPage(match[1]||'general-settings'):null}
function settingsPlaceholderRows(page){if(page==='agent')return[['Model',modelDisplay(selectedModel())],['Reasoning effort',reasoningLabel($('#effortSelect').value)],['Approval',selectedPermission().label],['Web search','Automatic']];return settingsPages[page]?.rows||[]}
function renderSettingsPlaceholder(page){const definition=settingsPages[page],title=$('#settingsPlaceholderTitle'),description=$('#settingsPlaceholderDescription'),rows=$('#settingsPlaceholderRows');title.textContent=t(definition.title);description.hidden=true;description.textContent='';rows.replaceChildren();for(const [label,value] of settingsPlaceholderRows(page)){const row=document.createElement('div');row.className='settings-row settings-readonly-row';const copy=document.createElement('span'),strong=document.createElement('strong'),status=document.createElement('span');strong.textContent=t(label);copy.append(strong);status.textContent=t(value);row.append(copy,status);rows.append(row)}}
function transferSize(n) {
  if (n < 1024) return n + ' B';
  return n < 1048576 ? (n/1024).toFixed(1) + ' KiB' : (n/1048576).toFixed(1) + ' MiB';
}
async function showTransferStats() {
  const row = $('#trafficRow');
  if (!row) return;
  const socket = state.ws;
  row.hidden = !socket || state.trafficSocket !== socket || !state.connected;
  if (row.hidden) return;
  try {
    const stats = await rpc('host/traffic');
    if (socket !== state.ws || !stats) return;
    const percent = stats.original ? Math.max(0,100 - stats.sent*100/stats.original) : 0;
    $('#trafficRatio').textContent = t('{value}% saved',{value:percent.toFixed(1)});
    $('#trafficSize').textContent = transferSize(stats.original) + ' → ' + transferSize(stats.sent);
    $('#trafficDetails').textContent = t('{lists} unchanged lists · {events} events merged',
      {lists:stats.unchanged,events:stats.merged});
    $('#remoteTraffic').hidden = !stats.remote;
    if (stats.remote) $('#remoteSize').textContent = t('Received {down} · Sent {up}',
      {down:transferSize(stats.remote.received),up:transferSize(stats.remote.sent)});
  } catch { row.hidden = true; }
}
function setSettingsPage(page='general-settings',{updateRoute=true}={}){if(page==='general-settings')void showTransferStats();const previous=$('#settingsContent').dataset.page;const selected=normalizeSettingsPage(page),contentPage=['general-settings','profile','keyboard-shortcuts'].includes(selected)?selected:'placeholder';for(const button of document.querySelectorAll('[data-settings-page]'))button.classList.toggle('active',button.dataset.settingsPage===selected);for(const content of document.querySelectorAll('[data-settings-content]'))content.hidden=content.dataset.settingsContent!==contentPage;if(contentPage==='placeholder')renderSettingsPlaceholder(selected);$('#settingsPageTitle').textContent=t(settingsPages[selected].title);$('#settingsContent').dataset.page=selected;if(previous!==selected)revealScene(document.querySelector(`[data-settings-content="${contentPage}"]`),'forward');$('#settingsContent')?.scrollTo({top:0});if(updateRoute&&settingsRoutePage())history.replaceState({...history.state,codexWebuiSettings:true},'',endpoint(`/settings/${selected}`))}
function filterSettingsNavigation(query=''){const normalized=query.trim().toLocaleLowerCase(),clear=$('#clearSettingsSearch');let visible=0;if(clear)clear.hidden=!normalized;for(const group of document.querySelectorAll('[data-settings-group]')){let groupVisible=0;for(const button of group.querySelectorAll('[data-settings-page]')){const available=button.dataset.settingsAvailable!=='false',matches=!normalized||button.textContent.toLocaleLowerCase().includes(normalized);button.hidden=!available||!matches;if(!button.hidden){groupVisible++;visible++}}group.hidden=groupVisible===0}$('#settingsNavEmpty').hidden=visible!==0}
function clearSettingsSearch(){const input=$('#settingsSearch');input.value='';filterSettingsNavigation();input.focus()}
function showSettingsMobileNavigation(){const dialog=$('#settingsDialog');dialog.dataset.mobilePage='false';revealScene(dialog.querySelector('.settings-nav'),'back');requestAnimationFrame(()=>$('#settingsSearch').focus())}
function syncSettingsResponsiveLayout(){const mobile=matchMedia('(max-width:480px)').matches;if(mobile===settingsMobileLayout)return;settingsMobileLayout=mobile;const dialog=$('#settingsDialog');if(dialog.open)dialog.dataset.mobilePage=String(mobile)}
function hideSettings(){const dialog=$('#settingsDialog');if(dialog.open)dialog.close();document.body.classList.remove('settings-open')}
function closeSettings(){if(settingsRoutePage()){if(typeof history.state?.codexSettingsReturnPath==='string'){history.back();return}history.replaceState({},'','/');hideSettings();return}hideSettings()}
$('#closeSettingsNav').onclick=closeSettings;$('#settingsMobileBack').onclick=showSettingsMobileNavigation;for(const button of document.querySelectorAll('.settings-page .settings-mobile-back'))button.onclick=showSettingsMobileNavigation;$('#settingsSearch').oninput=event=>filterSettingsNavigation(event.currentTarget.value);$('#clearSettingsSearch').onclick=clearSettingsSearch;$('#settingsSearch').onkeydown=event=>{if(event.key==='Escape'&&event.currentTarget.value){event.preventDefault();clearSettingsSearch()}};addEventListener('resize',syncSettingsResponsiveLayout);addEventListener('popstate',()=>{const page=settingsRoutePage();if(page){showSettings(page,{updateRoute:false});return}hideSettings()});
function showSettings(page='general-settings',{updateRoute=true}={}){toggleAccountMenu(false);syncPermissionSettings();$('#settingsPermissionValue').textContent=t(selectedPermission().label);$('#settingsProjectValue').textContent=state.projectless?t('No project'):shortPath(state.active?.cwd||$('#projectPath').textContent);$('#settingsSearch').value='';filterSettingsNavigation();setSettingsPage(page,{updateRoute});const dialog=$('#settingsDialog'),mobile=matchMedia('(max-width:480px)').matches;settingsMobileLayout=mobile;dialog.dataset.mobilePage=String(mobile);if(!dialog.open)dialog.show();document.body.classList.add('settings-open');requestAnimationFrame(()=>{const target=mobile?dialog.querySelector('[data-settings-content]:not([hidden]) .settings-mobile-back'):document.querySelector('.settings-nav-back');target?.focus()})}
function openSettings(page='general-settings'){const selected=normalizeSettingsPage(page),current=settingsRoutePage();if(!current){history.pushState({codexWebuiSettings:true,codexSettingsReturnPath:location.pathname+location.search+location.hash},'',endpoint(`/settings/${selected}`))}else if(current!==selected){history.replaceState({...history.state,codexWebuiSettings:true},'',endpoint(`/settings/${selected}`))}showSettings(selected,{updateRoute:false})}
const reasoningLabels={none:'None',minimal:'Minimal',low:'Low',medium:'Medium',high:'High',xhigh:'Extra High',max:'Max',ultra:'Ultra'};
function reasoningLabel(value){return t(reasoningLabels[value]||String(value||'Medium'))}
function modelDisplay(model,stripPrefix=false){const value=String(model?.displayName||model?.model||state.selectedModel||'Select model').trim();if(!stripPrefix)return value;return value.replace(/^GPT-/i,'').trim()||value}
function selectedModel(){return state.models.find(x=>x.model===state.selectedModel)}
const modelPrefs = sharedModels({
  fetch:apiFetch, current:()=>state.active?.id,
  changed:()=>{if(state.models.length)renderModels()},
  warn:()=>toast(t('Could not sync model settings. Check your connection and try again.'),5000),
});
function modelChoice() {
  return {model:state.selectedModel, effort:$('#effortSelect').value, fast:state.fast};
}
function saveModelChoice() {
  const choice=modelChoice();
  if(modelPrefs.enabled) return modelPrefs.save(state.active?.id,choice);
  // Compatibility with a cached page or gateway without preference events.
  preferences.setItem('codex-webui-model',choice.model);
  preferences.setItem('codex-webui-effort:'+choice.model,choice.effort);
  preferences.setItem('codex-webui-fast:'+choice.model,String(choice.fast));
}
function renderModels(){
  if(!state.models.length)return;
  const saved=modelPrefs.enabled ? modelPrefs.selected() : {model:preferences.getItem('codex-webui-model')};
  const selection=selectModelState(state.models,saved?.model,state.config.defaults);
  state.selectedModel=selection.model;
  const choice=saved?.model===selection.model?saved:null;
  const localEffort=!modelPrefs.enabled && preferences.getItem('codex-webui-effort:'+selection.model);
  updateEfforts(choice?.effort || localEffort || selection.effort);
  state.fast=modelPrefs.enabled ? !!choice?.fast : preferences.getItem('codex-webui-fast:'+selection.model)==='true';
  syncModelLabel();
  if(!$('#modelMenu').hidden && $('#modelMenu .model-list'))renderModelSubmenu();
  else renderModelMenuMain();
}
function chooseModel(model,keepOpen=false){
  const remembered=modelPrefs.enabled ? modelPrefs.remembered(model) : {
    effort:preferences.getItem('codex-webui-effort:'+model), fast:preferences.getItem('codex-webui-fast:'+model)==='true',
  };
  state.selectedModel=model;
  updateEfforts(remembered?.effort || $('#effortSelect').value);
  state.fast=!!remembered?.fast;
  syncModelLabel();
  saveModelChoice();
  if(keepOpen)renderModelMenuMain();else closeModelMenu();
  toast(`Model: ${modelDisplay(selectedModel())}`);
}
function syncModelLabel(){
  const model=selectedModel();
  $('#modelLabel').textContent=modelDisplay(model,true);
  $('#effortLabel').textContent=reasoningLabel($('#effortSelect').value);
  syncFastButton();
}
function supportsFast(model){
  return model?.serviceTiers?.some(tier=>tier.id==='priority')
    ?? model?.additionalSpeedTiers?.includes('fast') ?? false;
}
function syncFastButton(){
  const button=$('#fastButton'), supported=supportsFast(selectedModel());
  state.fast=supported && !!state.fast;
  button.disabled=!supported;
  button.setAttribute('aria-pressed',String(state.fast));
  button.title=t(!supported?'Fast unavailable for this model':state.fast?'Fast on':'Toggle faster responses with increased usage');
}
function toggleFast(){
  if(!supportsFast(selectedModel())){toast(t('Fast unavailable for this model'));return}
  state.fast=!state.fast;
  syncFastButton();
  saveModelChoice();
  toast(t(state.fast?'Fast on for future messages · Increased usage':'Fast off for future messages'));
}
$('#fastButton').onclick=toggleFast;
function updateEfforts(preferred){
  const model=selectedModel(),effort=$('#effortSelect');effort.innerHTML='';
  const supported=model?.supportedReasoningEfforts||[{reasoningEffort:'medium'}],values=supported.map(item=>item.reasoningEffort).filter(Boolean),selected=[preferred,model?.defaultReasoningEffort,values[0],'medium'].find(value=>values.includes(value))||'medium';
  for(const value of values.length?values:['medium']){const option=document.createElement('option');option.value=value;option.textContent=value;option.selected=value===selected;effort.append(option)}
  $('#effortLabel').textContent=reasoningLabel(effort.value);
}
function contextUsageValue(tokenUsage){const contextWindow=Number(tokenUsage?.modelContextWindow),totalTokens=Number(tokenUsage?.last?.totalTokens);if(!Number.isFinite(contextWindow)||contextWindow<=0||!Number.isFinite(totalTokens)||totalTokens<0)return null;const usedTokens=Math.min(totalTokens,contextWindow),percent=usedTokens/contextWindow*100;return Number.isFinite(percent)?{percent,usedTokens,contextWindow,remainingTokens:Math.max(contextWindow-usedTokens,0)}:null}
function renderContextUsage(){const indicator=$('#contextUsage'),usage=state.active?.id?contextUsageValue(state.tokenUsage.get(state.active.id)):null;if(!indicator)return;if(!usage){indicator.hidden=true;indicator.removeAttribute('data-tooltip');return}const percent=Math.max(0,Math.min(usage.percent,100)),rounded=Math.round(percent),remaining=Math.max(0,100-rounded),usedThousands=Math.round(usage.usedTokens/1000),windowThousands=Math.round(usage.contextWindow/1000),status=rounded>=50?`${rounded}% full`:`${rounded}% used (${remaining}% left)`;indicator.hidden=false;indicator.style.setProperty('--context-percent',String(percent));indicator.setAttribute('aria-label',`Context usage: ${rounded}%`);indicator.dataset.tooltip=`Context window:\n${status}\n${usedThousands}k / ${windowThousands}k tokens used`}
function menuTitle(text,back=false){return `<div class="model-menu-title-row">${back?`<button type="button" class="model-menu-back" id="modelMenuBack" aria-label="Back">${codexIcon('chevronLeft')}</button>`:''}<div class="model-menu-title">${escapeHtml(text)}</div></div>`}
function renderModelMenuMain(){const menu=$('#modelMenu'),model=selectedModel(),effort=$('#effortSelect');menu.innerHTML=`<div class="model-menu-view model-menu-view-main">${menuTitle('Reasoning')}<div class="model-menu-list" data-model-menu-efforts></div><div class="model-menu-separator"></div><button type="button" class="model-submenu-button" id="modelSubmenuButton"><span>Model</span><span class="model-submenu-value">${escapeHtml(modelDisplay(model))}</span>${codexIcon('chevronRight')}</button></div>`;const list=menu.querySelector('[data-model-menu-efforts]');for(const option of effort.options){const button=document.createElement('button');button.type='button';button.className='model-effort-row';button.dataset.value=option.value;button.setAttribute('aria-checked',String(option.selected));button.innerHTML=`<span>${escapeHtml(reasoningLabel(option.value))}</span><span class="model-check">${option.selected?codexIcon('check'):''}</span>`;button.onclick=()=>chooseEffort(option.value);list.append(button)}menu.querySelector('#modelSubmenuButton').onclick=renderModelSubmenu}
function renderModelSubmenu(){const menu=$('#modelMenu');menu.innerHTML=`<div class="model-menu-view model-menu-view-models">${menuTitle('Model',true)}<div class="model-menu-list model-list"></div></div>`;menu.querySelector('#modelMenuBack').onclick=renderModelMenuMain;const list=menu.querySelector('.model-list');for(const model of state.models){const button=document.createElement('button');button.type='button';button.className='model-option';button.role='menuitemradio';button.dataset.model=model.model;button.setAttribute('aria-checked',String(model.model===state.selectedModel));button.innerHTML=`<span class="model-option-copy"><strong>${escapeHtml(modelDisplay(model))}</strong>${model.description?`<small>${escapeHtml(model.description)}</small>`:''}</span><span class="model-check">${model.model===state.selectedModel?codexIcon('check'):''}</span>`;button.onclick=()=>chooseModel(model.model);list.append(button)}}
function chooseEffort(value){const effort=$('#effortSelect');if(![...effort.options].some(option=>option.value===value))return;effort.value=value;$('#effortLabel').textContent=reasoningLabel(value);saveModelChoice();closeModelMenu();toast(`Reasoning: ${reasoningLabel(value)}`)}
function openModelMenu(view='main'){if(view==='models')renderModelSubmenu();else renderModelMenuMain();$('#modelMenu').hidden=false;$('#modelButton').setAttribute('aria-expanded','true')}
function toggleModelMenu(){const menu=$('#modelMenu');if(menu.hidden)openModelMenu();else closeModelMenu()}
function closeModelMenu(){const menu=$('#modelMenu');menu.hidden=true;$('#modelButton').setAttribute('aria-expanded','false')}
const permissionModes={
  default:{kind:'legacy',label:'Ask for approval',description:'Always ask for permission before editing external files or using the internet',icon:'shield',approvalPolicy:'on-request',approvalsReviewer:'user',sandbox:'workspace-write'},
  'guardian-approvals':{kind:'legacy',label:'Approve for me',description:'Only ask for actions detected as potentially unsafe',icon:'shield',approvalPolicy:'on-request',approvalsReviewer:'auto_review',sandbox:'workspace-write'},
  'full-access':{kind:'legacy',label:'Full access',description:'Unrestricted access to the internet and any file on your computer',icon:'terminal',approvalPolicy:'never',approvalsReviewer:'user',sandbox:'danger-full-access'},
};
const PERMISSION_PROFILE_PREFIX='profile:';
const RESERVED_PERMISSION_PROFILE_IDS=new Set(['default','guardian-approvals','full-access','custom']);
function permissionProfileCwd(){if(state.projectless)return null;const path=state.active?.cwd||state.workspaceContext?.cwd||preferences.getItem('codex-webui-project')||state.config.defaultCwd||null;return typeof path==='string'&&path.startsWith('~')?state.config.home+path.slice(1):path}
function permissionProfileId(mode=state.permissionMode){return String(mode||'').startsWith(PERMISSION_PROFILE_PREFIX)?String(mode).slice(PERMISSION_PROFILE_PREFIX.length):null}
function autoReviewSupported(){return state.account?.type==='chatgpt'}
function permissionModeDefinition(mode=state.permissionMode){if(permissionModes[mode])return{mode,...permissionModes[mode]};const profileId=permissionProfileId(mode),profile=profileId&&state.permissionProfiles.find(item=>item.id===profileId);return profile?{kind:'profile',mode,profileId,label:profile.id,description:profile.description||'Custom permission profile',icon:'file',allowed:profile.allowed!==false}:null}
function permissionModeAvailable(mode=state.permissionMode){const selected=permissionModeDefinition(mode);if(!selected||selected.allowed===false)return false;if(mode==='guardian-approvals')return autoReviewSupported();if(mode==='full-access')return state.permissionVisibility.fullAccess;return true}
function normalizePermissionMode(){if(permissionModeAvailable())return;state.permissionMode='default';preferences.setItem('codex-webui-permission-mode','default')}
function selectedPermission(){normalizePermissionMode();return permissionModeDefinition()||{mode:'default',...permissionModes.default}}
function setPermissionProfiles(profiles=[]){const seen=new Set;state.permissionProfiles=(Array.isArray(profiles)?profiles:[]).flatMap(profile=>{if(!profile||typeof profile.id!=='string')return[];const id=profile.id.trim(),key=id.toLocaleLowerCase();if(!id||id.startsWith(':')||RESERVED_PERMISSION_PROFILE_IDS.has(key)||seen.has(key))return[];seen.add(key);return[{id,description:typeof profile.description==='string'?profile.description:'',allowed:profile.allowed!==false}]});normalizePermissionMode();syncPermissionControl()}
async function loadPermissionProfiles(){if(!state.connected)return;const requestId=permissionProfileRequestGate.next();try{const result=await rpc('permissionProfile/list',{cwd:permissionProfileCwd(),limit:100});if(permissionProfileRequestGate.isCurrent(requestId))setPermissionProfiles(result.data||[])}catch{if(permissionProfileRequestGate.isCurrent(requestId))setPermissionProfiles([])}}
function permissionThreadPolicy(){const selected=selectedPermission();if(selected.kind==='profile')return{permissions:selected.profileId};return{approvalPolicy:selected.approvalPolicy,approvalsReviewer:selected.approvalsReviewer,sandbox:selected.sandbox}}
function permissionTurnPolicy(cwd){const selected=selectedPermission();if(selected.kind==='profile')return{permissions:selected.profileId,approvalPolicy:null,approvalsReviewer:null};const sandboxPolicy=selected.sandbox==='danger-full-access'?{type:'dangerFullAccess'}:{type:'workspaceWrite',writableRoots:cwd?[cwd]:[],networkAccess:false,excludeTmpdirEnvVar:false,excludeSlashTmp:false};return{permissions:null,approvalPolicy:selected.approvalPolicy,approvalsReviewer:selected.approvalsReviewer,sandboxPolicy}}
function renderPermissionMenu(){const list=$('#permissionOptions');if(!list)return;list.innerHTML='';const modes=['default'];if(autoReviewSupported())modes.push('guardian-approvals');if(state.permissionVisibility.fullAccess)modes.push('full-access');for(const profile of state.permissionProfiles)modes.push(`${PERMISSION_PROFILE_PREFIX}${profile.id}`);for(const mode of modes){const option=permissionModeDefinition(mode);if(!option)continue;const checked=mode===state.permissionMode,button=document.createElement('button');button.type='button';button.className='permission-option';button.dataset.permissionMode=mode;button.role='menuitemradio';button.disabled=option.allowed===false;button.setAttribute('aria-checked',String(checked));const description=option.allowed===false?'Not allowed by managed settings':option.description;button.innerHTML=`<span class="permission-option-icon">${codexIcon(option.icon)}</span><span class="permission-option-copy"><strong>${escapeHtml(option.optionLabel||option.label)}</strong><small>${escapeHtml(description)}</small></span><span class="permission-option-check">${checked?codexIcon('check'):''}</span>`;button.onclick=()=>choosePermissionMode(mode);list.append(button)}}
function syncPermissionSettings(){const autoRow=$('#settingsAutoReviewRow'),autoToggle=$('#settingsAutoReviewToggle'),fullToggle=$('#settingsFullAccessToggle');if(autoRow)autoRow.hidden=true;if(autoToggle)autoToggle.checked=autoReviewSupported();if(fullToggle)fullToggle.checked=state.permissionVisibility.fullAccess;syncTaskNotifySettings()}
const TASK_NOTIFY_STORAGE_KEY='codex-webui-task-notify';
function taskNotifyEnabled(){return preferences.getItem(TASK_NOTIFY_STORAGE_KEY)!=='false'}
const playCompletion = completionSound();
function syncTaskNotifySettings() {
  const toggle = $('#settingsTaskNotifyToggle');
  if (toggle) toggle.checked = taskNotifyEnabled();
}
async function setTaskNotifyEnabled(enabled) {
  preferences.setItem(TASK_NOTIFY_STORAGE_KEY, String(!!enabled));
  if (enabled && window.Notification?.permission === 'default') {
    try { await Notification.requestPermission(); } catch {}
  }
  syncTaskNotifySettings();
  if (enabled && window.Notification?.permission === 'denied') toast(t('Browser notifications are blocked'));
}
function maybeNotifyTaskCompleted(p) {
  if (p.webuiNotify === false || !taskNotifyEnabled()) return;
  if (document.hasFocus() && !document.hidden && !window.webkit?.messageHandlers?.mobile) {
    playCompletion(p.turn);
    return;
  }
  if (window.Notification?.permission !== 'granted') return;
  const thread = state.threads.find(x => x.id === p.threadId);
  try {
    new Notification(t('Task completed'), {
      body:notificationText(thread?.name) || t('Task completed'), tag:`codex-turn-${p.turn?.id || Date.now()}`,
      data:{threadId:pushThread(p.threadId), status:p.turn?.status},
    });
  } catch {}
}
function requestTaskNotifyPermission(){if(taskNotifyEnabled()&&'Notification'in window&&Notification.permission==='default')Notification.requestPermission().catch(()=>{})}
function syncPermissionControl(){normalizePermissionMode();voice.settingsChanged();const selected=selectedPermission();$('#modeButton .control-label').textContent=t(state.planMode?'Plan mode':selected.label);$('#modeButton').classList.toggle('active',state.planMode||state.permissionMode!=='default');if($('#settingsPermissionValue'))$('#settingsPermissionValue').textContent=t(selected.label);syncPermissionSettings();renderPermissionMenu()}
function setPermissionMode(mode){if(!permissionModeAvailable(mode))return;const selected=permissionModeDefinition(mode);state.permissionMode=mode;preferences.setItem('codex-webui-permission-mode',mode);syncPermissionControl();closePermissionMenu();toast(selected.label)}
function setPermissionVisibility(kind,enabled){state.permissionVisibility[kind]=Boolean(enabled);preferences.setItem(kind==='autoReview'?'codex-webui-permission-auto-review':'codex-webui-permission-full-access',String(Boolean(enabled)));normalizePermissionMode();syncPermissionControl()}
function openPermissionMenu(){closeModelMenu();syncPermissionControl();$('#permissionMenu').hidden=false;$('#modeButton').setAttribute('aria-expanded','true')}
function closePermissionMenu(){const menu=$('#permissionMenu');menu.hidden=true;$('#modeButton').setAttribute('aria-expanded','false')}
function togglePermissionMenu(){if($('#permissionMenu').hidden)openPermissionMenu();else closePermissionMenu()}
function choosePermissionMode(mode){closePermissionMenu();if(mode==='full-access'&&state.permissionMode!=='full-access'){pendingFullAccessAction='select';const dialog=$('#fullAccessDialog');if(!dialog.open)dialog.showModal();return}setPermissionMode(mode)}
let folderListRequest=0;
function folderRow(folder) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'folder-item';
  button.innerHTML = codexIcon('folderOpen') + '<span></span>';
  button.lastElementChild.textContent = folder.name;
  button.ondblclick = () => loadFolders(folder.path);
  button.onclick = () => {
    folderBrowse.selected = folder.path;
    $('#folderSelection').textContent = folder.path;
    $('#folderConfirm').disabled = false;
    $('#folderList .selected')?.classList.remove('selected');
    button.classList.add('selected');
  };
  return button;
}
function syncNewFolderButton() {
  $('#folderNew').disabled = !folderBrowse.selected || (windows && folderBrowse.path === '/') ||
    $('#folderPathInput').value !== folderBrowse.path;
}
async function loadFolders(path = folderBrowse.path) {
  const list = $('#folderList'), request = ++folderListRequest, finish = beginPending(list);
  folderBrowse.selected = null;
  $('#folderSelection').textContent = t('No folder selected');
  $('#folderConfirm').disabled = $('#folderNew').disabled = true;
  list.innerHTML = '<div class="list-state inline-pending">Loading folders…</div>';
  try {
    const response = await apiFetch('/api/folders?path=' + encodeURIComponent(path));
    const data = await response.json();
    if (request !== folderListRequest) return;
    if (!response.ok) throw new Error(data.error || 'Cannot browse folder');
    folderBrowse = {path:data.path, parent:data.parent, selected:data.path};
    $('#folderPathInput').value = data.path;
    $('#folderSelection').textContent = data.path;
    $('#folderConfirm').disabled = windows && data.path === '/';
    $('#folderUp').disabled = !data.parent;
    syncNewFolderButton();
    list.replaceChildren(...data.folders.map(folderRow));
    if (!data.folders.length) list.innerHTML = '<div class="list-state">No subfolders</div>';
  } catch (error) {
    if (request === folderListRequest) list.innerHTML = '<div class="list-state">' + escapeHtml(error.message) + '</div>';
  } finally { finish(); }
}
function editFolderName(editing) {
  $('#folderEditor').hidden = !editing;
  $('#folderNew').setAttribute('aria-expanded', String(editing));
  $('#folderNavigation').inert = $('#folderList').inert = editing;
  $('#folderConfirm').disabled = editing;
  $('#folderName').value = $('#folderError').textContent = '';
  $('#folderCreate').disabled = true;
  if ($('#folderDialog').open) (editing ? $('#folderName') : $('#folderNew')).focus();
}
async function createProjectFolder() {
  const button = $('#folderCreate'), input = $('#folderName'), name = input.value.trim();
  if (!name || button.disabled || $('#folderEditor').hidden) return;
  const request = folderListRequest, finish = beginPending(button);
  button.disabled = input.readOnly = $('#folderDiscard').disabled = true;
  try {
    const response = await apiFetch('/api/folders', {
      method:'POST', headers:{'content-type':'application/json'},
      body:JSON.stringify({path:folderBrowse.path, name}),
    });
    const folder = await response.json();
    if (request !== folderListRequest || !$('#folderDialog').open) return;
    if (response.ok && Array.isArray(folder.folders)) throw new Error('Restart Codex WebUI to enable folder creation.');
    if (response.status !== 201 || !folder.path) throw new Error(folder.error || 'Could not create folder.');
    editFolderName(false);
    const row = folderRow(folder);
    $('#folderList .list-state')?.remove();
    $('#folderList').prepend(row);
    row.click();
    $('#folderList').scrollTop = 0;
    $('#folderConfirm').focus();
  } catch (error) {
    if (request !== folderListRequest || !$('#folderDialog').open) return;
    $('#folderError').textContent = t(error.message);
    input.focus();
    input.select();
  } finally {
    finish();
    if (request === folderListRequest) {
      input.readOnly = $('#folderDiscard').disabled = false;
      button.disabled = !input.value.trim();
    }
  }
}
$('#folderPathInput').oninput = syncNewFolderButton;
$('#folderNew').onclick = () => editFolderName(true);
$('#folderDiscard').onclick = () => editFolderName(false);
$('#folderCreate').onclick = createProjectFolder;
$('#folderName').oninput = event => {
  $('#folderError').textContent = '';
  $('#folderCreate').disabled = !event.target.value.trim();
};
$('#folderName').onkeydown = event => {
  if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  void createProjectFolder();
};
$('#folderDialog').oncancel = event => {
  if ($('#folderEditor').hidden) return;
  event.preventDefault();
  if (!$('#folderName').readOnly) editFolderName(false);
};
$('#folderDialog').onclose = () => {
  if ($('#folderDialog').open) return;
  folderListRequest++;
  $('#folderName').readOnly = $('#folderDiscard').disabled = false;
  editFolderName(false);
};
function openFolderPicker(){const dialog=$('#folderDialog');folderBrowse.selected=null;dialog.showModal();loadFolders(state.projectless?(state.config.defaultCwd||'~/projects'):($('#projectPath').textContent||'~/projects'));$('#projectlessOption').classList.toggle('selected',state.projectless)}
async function syncWorkspaceContext(path){const requestId=workspaceContextRequestGate.next();try{const response=await apiFetch(`/api/workspace/context?cwd=${encodeURIComponent(path)}`,{cache:'no-store'}),context=await response.json();if(!response.ok)throw new Error(context.error||'Workspace context unavailable');if(!workspaceContextRequestGate.isCurrent(requestId)||state.projectless)return;state.workspaceContext=context;if(!state.active)showEmpty()}catch{if(workspaceContextRequestGate.isCurrent(requestId)&&!state.projectless){state.workspaceContext={cwd:path,project:path.split('/').filter(Boolean).at(-1)||path,environment:'Local',branch:'No branch'};if(!state.active)showEmpty()}}}
function syncProjectControl(){const button=$('#composerProjectButton'),label=$('#composerProjectLabel');button.hidden=Boolean(state.active);label.textContent=state.projectless?'Tasks':($('#projectName').textContent||'Project')}
function refreshComposerPlaceholder(){const followUpType=state.active?(state.active.source==='cloud'?'cloud':'local'):undefined;$('#prompt').placeholder=resolveComposerPlaceholder({followUpType,composerMode:state.composerMode,cloudStartingState:state.cloudStartingState,isBackgroundSubagentsPanelVisible:state.backgroundAgentsVisible,isGoalModeActive:state.goalMode,isPlanModeActive:state.planMode,placeholderText:state.placeholderText,isHome:!state.active})}
function setWorkspace(path){const name=path.split('/').filter(Boolean).at(-1)||path,resolved=path.replace(/^~/,state.config.home);workspaceContextRequestGate.next();state.projectless=false;state.workspaceContext={cwd:resolved,project:name,environment:'Local',branch:null};$('#projectPath').textContent=shortPath(path);$('#projectName').textContent=name;preferences.setItem('codex-webui-project',path);syncProjectControl();if(!state.active)showEmpty();if(!$('#summaryPanel').hidden)syncSummaryPanel();syncWorkspaceContext(resolved);if(state.connected)loadPermissionProfiles();renderSideFiles()}
function setProjectless(){workspaceContextRequestGate.next();state.projectless=true;state.workspaceContext=null;$('#projectPath').textContent='~';$('#projectName').textContent=t('Tasks');preferences.setItem('codex-webui-project','~');syncProjectControl();if(!state.active){$('#threadPath').textContent='';showEmpty()}if(!$('#summaryPanel').hidden)syncSummaryPanel();if(state.connected)loadPermissionProfiles();renderSideFiles()}
function resetReviewState(){state.turnDiffs.clear();state.activeReview=null;reviewPatchState='undo';$('#reviewTab').hidden=true;if(!$('#reviewPanelContent').hidden)setSidePanelView('launcher','New tab');renderChanges()}
const answeredQuestions = new Map();
function clearConversationRuntime(){
  processes.clear();
  historyBase=null;
  taskCards.reset();
  answeredQuestions.clear();
  stopHistoryAnchor();
  clearHistoryControls();
  stopOpeningFollow();
  historyScrollTop=0;
  readingHistory=false;
  for(const animation of state.motion.values())animation?.destroy?.();state.items.clear();state.turns.clear();state.activities.clear();state.activityItems.clear();state.sideTasks.clear();state.dividers.clear();state.motion.clear();state.requestCards.clear();renderSideTasks()}
// The app's existing draft bridge accepts thread: keys, scoped to this SSH
// destination. Reserve a non-UUID key for navigation across loopback ports.
const lastThreadKey = 'thread:@last-opened' + (runtime && runtime !== 'wsl' ? '-' + runtime : '');
function rememberActiveThread(id) {
  mobileState('active',id);
  if (id) preferences.setItem(ACTIVE_THREAD_STORAGE_KEY,id);
  else preferences.removeItem(ACTIVE_THREAD_STORAGE_KEY);
  const native = window.webkit?.messageHandlers?.codexDrafts;
  native?.postMessage({key:lastThreadKey,value:id || ''}).catch(()=>{});
}
async function restoreLastThread() {
  // A recent-chat click targets this document only. Never let an older
  // native last-opened value win the race after switching environments.
  const destination = history.state;
  if (destination?.target === runtime && typeof destination.recentThread === 'string') {
    history.replaceState(null,'');
    const opened = await openThread(destination.recentThread,null,'recent');
    if (!opened && !state.active) {
      showEmpty();
      setMobileSidebarOpen(true);
      toast(t('Could not open this conversation'));
    }
    return opened;
  }
  const generation = activeThreadSyncGeneration;
  const native = window.webkit?.messageHandlers?.codexDrafts;
  let id = preferences.getItem(ACTIVE_THREAD_STORAGE_KEY);
  if (native) {
    try { id = await native.postMessage({key:lastThreadKey}) || id; }
    catch { /* Fall back to the current WebView if the app store is unavailable. */ }
  }
  if (!id || generation !== activeThreadSyncGeneration || state.active || !state.connected) return;
  return openThread(id, null, 'restore');
}
function startNewTask(){
  const wasReading=Boolean(state.active||$('#conversation').getAttribute('aria-busy')==='true');
  setMobileSidebarOpen(false);
  resetActiveThreadSync();beginComposerDraft();setActiveTurnId('');rememberActiveThread(null);state.active=null;scheduleWatch();renderModels();state.composerMentions=[];state.turnWindow=null;clearConversationRuntime();state.changes.clear();resetReviewState();closeComposerAutocomplete();$('#threadTitle').textContent=t('New task');$('#threadPath').textContent=state.projectless?'':$('#projectPath').textContent;openNewDraft();setPlanMode(false);syncProjectControl();renderContextTray();renderContextUsage();resizePrompt();if(!$('#summaryPanel').hidden)syncSummaryPanel();showEmpty();if(wasReading)revealScene($('#conversation'),'back');renderThreads();renderSideFiles();$('#prompt').focus()
}
function useSelectedFolder(){if(!folderBrowse.selected)return;setWorkspace(folderBrowse.selected);$('#folderDialog').close();startNewTask()}
function useProjectless(){setProjectless();$('#folderDialog').close();startNewTask()}
function titleOf(thread) {
  const title = thread.name || agentPath(thread) || thread.agentNickname || thread.preview || '';
  // Recent conversations can contain just the first 240 characters.
  const spoken = voiceInputText(title, true);
  if (spoken === '') return t('Voice conversation');
  return ((spoken ?? title) || 'Untitled task').replace(/\s+/g,' ').trim().slice(0,110);
}
function shortPath(path=''){if(windows)return path;const home=state.config.home;return home&&path.startsWith(home)?'~'+path.slice(home.length):path}
function withSidebarProject(thread){
  if(!thread.projectId&&(thread.projectless||thread.workspaceKind==='projectless'))return {...thread,sidebarProject:undefined};
  if(thread.sidebarProject)return thread;
  const match=state.threads.find(item=>item.sidebarProject&&(thread.projectId
    ? item.sidebarProject.id===thread.projectId
    : thread.cwd&&(item.sidebarProject.root===thread.cwd||(!item.projectId&&item.cwd===thread.cwd))));
  return match?{...thread,sidebarProject:match.sidebarProject}:thread;
}
function addStartedThread(thread){
  const index=state.threads.findIndex(item=>item.id===thread.id);
  const existing=state.threads[index];
  const started=withSidebarProject({...existing,...thread});
  // Rejoining an existing thread can also emit thread/started. The next
  // server list will report any real change in its activity order.
  if(existing){
    started.recencyAt=existing.recencyAt;
    started.updatedAt=existing.updatedAt;
    state.threads[index]=started;
  }else state.threads.unshift(started);
  threadListSignature='';
  return started;
}
function sidebarProjectKey(thread={}){
  if(thread.sidebarProject)return 'project:'+thread.sidebarProject.id;
  return thread.projectless||thread.workspaceKind==='projectless'||!thread.cwd?'__tasks__':String(thread.cwd).replace(/\/+$/,'')}
function sidebarProjectName(key){if(key==='__tasks__')return'Tasks';if(key===state.config.home)return'Home';return key.split('/').filter(Boolean).at(-1)||key}
function currentSidebarProjectKey(){
  if(state.active)return sidebarProjectKey(state.active);
  if(state.projectless)return '__tasks__';
  const cwd=String(state.workspaceContext?.cwd||$('#projectPath').textContent||'').replace(/^~/,state.config.home).replace(/\/+$/,'');
  const current=state.threads.find(thread=>thread.sidebarProject?.root===cwd)
    ||state.threads.find(thread=>thread.cwd===cwd&&thread.sidebarProject);
  return current?sidebarProjectKey(current):cwd;
}
function saveSidebarProjectExpansion(){preferences.setItem(SIDEBAR_PROJECT_EXPANSION_KEY,JSON.stringify(sidebarProjectExpansion))}
function confirmThreadDeletion(message){
  if(!document.documentElement.classList.contains('mobile-device'))return confirm(message);
  const dialog=$('#deleteThreadDialog');
  if(dialog.open)return false;
  $('#deleteThreadMessage').textContent=message;
  dialog.returnValue='cancel';
  dialog.showModal();
  return new Promise(resolve=>{
    dialog.addEventListener('close',()=>resolve(dialog.returnValue==='delete'),{once:true});
  });
}
async function deleteThread(thread){
  if(!thread?.id)return;
  const title=titleOf(thread);
  const message=t('Delete “{title}”? This permanently deletes the thread and its descendants.',{title});
  if(!await confirmThreadDeletion(message))return;
  try{
    await rpc('thread/delete',{threadId:thread.id});
    previews.save(thread.id,null);
    drafts.remove(thread.id);
    const wasActive=state.active?.id===thread.id;
    state.threads=state.threads.filter(item=>item.id!==thread.id);
    await refreshThreadList();
    if(wasActive)startNewTask();else renderThreads();
    toast(t('Thread deleted'));
  }catch(error){console.error('Could not delete thread',error);toast(t('Could not delete thread'))}
}
function syncThreadWorkingRow(row,status){
  if(!row)return;
  const waiting=status?.activeFlags?.some(flag=>flag==='waitingOnApproval'||flag==='waitingOnUserInput');
  const working=status?.type==='active'&&!waiting;
  row.querySelector('.thread-working-spinner').hidden=!working;
  if(working)row.setAttribute('aria-description',t('Working'));
  else row.removeAttribute('aria-description');
}
function updateSidebarThreadActivity(method,params){
  const threadId=params.threadId||state.active?.id;
  if(!threadId)return;
  const turnId=params.turn?.id;
  let status=params.status;
  if(method==='turn/started'){
    previews.save(threadId,null);
    if(turnId)sidebarActiveTurns.set(threadId,turnId);
    status={type:'active'};
  }else if(method==='turn/completed'){
    const active=sidebarActiveTurns.get(threadId);
    if(turnId&&active&&turnId!==active)return;
    sidebarActiveTurns.delete(threadId);
    status={type:'idle'};
  }else if(status?.type!=='active'){
    sidebarActiveTurns.delete(threadId);
  }
  if(!status)return;
  const index=state.threads.findIndex(item=>item.id===threadId);
  if(index>=0)state.threads[index]={...state.threads[index],status,sidebarStatus:undefined};
  recentChats?.activity(threadId,{status});
  syncThreadWorkingRow(document.querySelector(`#threadList .thread-item[data-id="${CSS.escape(threadId)}"]`),status);
  threadListSignature='';
}
// Replacing a pressed row can lose the click or send a tap to the new row
// under the finger. Keep native click and scroll handling, deferring only paint.
let sidebarPointer=null,sidebarPaintPending=false,sidebarReleaseTimer;
function finishSidebarPress(){
  clearTimeout(sidebarReleaseTimer);
  sidebarPointer=null;
  if(sidebarPaintPending)renderThreads();
}
$('#threadList').addEventListener('pointerdown',event=>{
  if(!event.isPrimary||event.button!==0)return;
  clearTimeout(sidebarReleaseTimer);
  sidebarPointer=event.pointerId;
});
$('#threadList').addEventListener('click',finishSidebarPress);
window.addEventListener('pointerup',event=>{
  if(event.pointerId!==sidebarPointer)return;
  // No click follows a release outside the list or a cancelled long press.
  sidebarReleaseTimer=setTimeout(finishSidebarPress,450);
},true);
window.addEventListener('pointercancel',event=>{
  if(event.pointerId===sidebarPointer)finishSidebarPress();
},true);
window.addEventListener('blur',finishSidebarPress);
// Keep automatically opened folders open during navigation. Explicit toggles
// still take precedence and are the only ones saved across page loads.
const openedProjects = new Set();
function setProjectExpanded(section, expanded) {
  section.querySelector('.sidebar-project-row').setAttribute('aria-expanded',String(expanded));
  const threads=section.querySelector('.sidebar-project-threads');
  threads.setAttribute('aria-hidden',String(!expanded));
  threads.classList.toggle('expanded',expanded);
}
function syncSidebarSelection(reveal=false) {
  recentChats?.render();
  for(const row of document.querySelectorAll('#threadList .thread-item')){
    const selected=row.dataset.id===state.active?.id;
    row.classList.toggle('active',selected);
    if(!selected){row.removeAttribute('aria-current');continue}
    row.setAttribute('aria-current','true');
    if(reveal){
      const section=row.closest('.sidebar-project-group');
      openedProjects.add(section.dataset.project);
      if(!row.parentElement.classList.contains('expanded')){
        setProjectExpanded(section,true);
        delete sidebarProjectExpansion[section.dataset.project];
        saveSidebarProjectExpansion();
      }
    }
  }
}
function threadRecency(thread){
  return Number(thread.recencyAt ?? thread.updatedAt) || 0;
}
function renderThreads(){
  if(sidebarPointer!==null){sidebarPaintPending=true;return}
  sidebarPaintPending=false;
  const list=$('#threadList'),q=$('#threadSearch').value.trim().toLowerCase(),groups=new Map;
  const focused=list.contains(document.activeElement)?document.activeElement:null;
  const rowId=focused?.closest('.thread-item')?.dataset.id,wasDelete=focused?.classList.contains('thread-delete');
  const groupKey=focused?.closest('.sidebar-project-group')?.dataset.project;
  const wasNew=focused?.classList.contains('sidebar-project-new');
  const currentKey=currentSidebarProjectKey();
  if(currentKey)openedProjects.add(currentKey);
  list.innerHTML='';
  const threadsToShow = state.active && !state.active.sideTask && !state.threads.some(item=>item.id===state.active.id)
    ? [...state.threads,state.active] : state.threads;
  for(const thread of threadsToShow){
    const key=sidebarProjectKey(thread);
    const group=groups.get(key)||{key,name:thread.sidebarProject?.name,threads:[],recency:0};
    group.root ||= thread.sidebarProject?.root;
    group.cwd ||= thread.cwd;
    group.recency=Math.max(group.recency,threadRecency(thread));
    groups.set(key,group);
    if(q&&!titleOf(thread).toLowerCase().includes(q)&&!thread.cwd?.toLowerCase().includes(q)&&!thread.sidebarProject?.name?.toLowerCase().includes(q))continue;
    group.threads.push(thread);
  }
  const ordered=[...groups.values()].sort((a,b)=>b.recency-a.recency);
  for(const group of ordered){
    if(!group.threads.length)continue;
    const expanded=Boolean(q)||(Object.hasOwn(sidebarProjectExpansion,group.key)
      ?sidebarProjectExpansion[group.key]:openedProjects.has(group.key));
    const section=document.createElement('section');
    section.className='sidebar-project-group';
    section.dataset.project=group.key;
    const header=document.createElement('div');
    header.className='sidebar-project-header';
    const heading=document.createElement('button');
    heading.type='button';
    heading.className='sidebar-project-row';
    heading.title=group.name||(group.key==='__tasks__'?t('Tasks'):shortPath(group.key));
    heading.innerHTML=`${codexIcon(group.key==='__tasks__'?'messageSquare':'folderOpen')}<span>${escapeHtml(group.name||sidebarProjectName(group.key))}</span>${codexIcon('chevronRight','sidebar-project-chevron')}`;
    header.append(heading);
    const cwd=group.root||group.cwd;
    if(group.key!=='__tasks__'&&cwd){
      const create=document.createElement('button');
      create.type='button';
      create.className='sidebar-project-new';
      create.title=t('New chat in {project}',{project:group.name||shortPath(cwd)});
      create.setAttribute('aria-label',create.title);
      create.innerHTML=codexIcon('plus');
      create.onclick=()=>{
        setWorkspace(cwd);
        startNewTask();
      };
      header.append(create);
    }
    const threads=document.createElement('div');
    threads.className='sidebar-project-threads';
    threads.style.setProperty('--sidebar-thread-count',String(group.threads.length));
    section.append(header,threads);
    setProjectExpanded(section,expanded);
    heading.onclick=()=>{
      const next=heading.getAttribute('aria-expanded')!=='true';
      sidebarProjectExpansion[group.key]=next;
      saveSidebarProjectExpansion();
      setProjectExpanded(section,next);
    };
    for(const thread of group.threads){
      const row=document.createElement('div');
      row.className='thread-item';
      row.dataset.id=thread.id;
      row.title=[titleOf(thread),shortPath(thread.cwd)].filter(Boolean).join(' — ');
      row.setAttribute('role','button');
      row.tabIndex=0;
      const name=document.createElement('span');
      name.className='thread-name';
      name.textContent=titleOf(thread);
      const meta=document.createElement('span');
      meta.className='thread-meta';
      const time=document.createElement('time');
      time.textContent=formatAge(thread.recencyAt||thread.updatedAt);
      meta.append(time);
      const remove=document.createElement('button');
      remove.type='button';
      remove.className='thread-delete';
      remove.title=t('Delete thread');
      remove.setAttribute('aria-label',t('Delete thread “{title}”',{title:titleOf(thread)}));
      remove.innerHTML=codexIcon('trash');
      remove.onkeydown=event=>event.stopPropagation();
      remove.onclick=event=>{event.stopPropagation();deleteThread(thread)};
      const spinner=document.createElement('span');
      spinner.className='turn-working-spinner thread-working-spinner';
      spinner.setAttribute('aria-hidden','true');
      row.append(spinner,name,meta,remove);
      syncThreadWorkingRow(row,thread.sidebarStatus??thread.status);
      row.onclick=event=>{
        if(!event.target.closest('.thread-delete'))void openThread(thread.id);
      };
      row.onkeydown=event=>{
        if(event.target.closest('.thread-delete'))return;
        if(event.key==='Enter'||event.key===' '){event.preventDefault();void openThread(thread.id)}
      };
      threads.append(row);
    }
    list.append(section);
  }
  syncSidebarSelection();
  if(!list.children.length)list.innerHTML='<div class="list-state">No matching tasks</div>';
  // List refresh and the navigation paint replace rows. Keep keyboard focus on its logical target.
  const restore=rowId?list.querySelector(`.thread-item[data-id="${CSS.escape(rowId)}"]${wasDelete?' .thread-delete':''}`):
    groupKey?list.querySelector(`[data-project="${CSS.escape(groupKey)}"] ${wasNew?'.sidebar-project-new':'.sidebar-project-row'}`):null;
  restore?.focus({preventScroll:true});
}
const pendingThreadSubscriptions = new Set();
async function subscribeToLoadedThread(thread) {
  if (!thread?.id || historyActions.reverting(thread.id) || !['idle', 'active'].includes(thread.status?.type)
      || pendingThreadSubscriptions.has(thread.id)) return;
  pendingThreadSubscriptions.add(thread.id);
  try {
    // Subscribe to the existing server-side thread so pending desktop
    // approval requests reach the browser without starting a second writer.
    await rpc('thread/resume', {threadId: thread.id, excludeTurns: true});
    if (state.active?.id === thread.id) queue.refresh();
  } catch (error) {
    console.warn('Could not subscribe to the loaded Codex thread', error.message);
  } finally {
    pendingThreadSubscriptions.delete(thread.id);
  }
}
function conversationNotice(message, kind) {
  const node=document.createElement('div');
  node.className='list-state conversation-loading conversation-notice';
  node.dataset.notice=kind;
  node.setAttribute('role','status');
  const label=document.createElement('span');
  label.dataset.i18nUi='';
  label.textContent=message;
  if(kind==='pending'){
    const shape=document.createElement('span');
    shape.className='conversation-skeleton';
    shape.setAttribute('aria-hidden','true');
    shape.innerHTML='<i></i><i></i><i></i>';
    node.append(shape);
  }
  node.append(label);
  return node;
}
// The root WKWebView must reload to isolate environments. Give the tap a
// visible response in the outgoing document as well as during reconnection.
function showDestination({title}){
  setMobileSidebarOpen(false);
  $('#threadTitle').textContent=title||'';
  $('#threadPath').textContent='';
  $('#threadReadHint').hidden=false;
  $('#conversation').replaceChildren(conversationNotice('Loading conversation…','pending'));
}
function finishConversationRead() {
  const root=$('#conversation');
  endPending(root);
  root.querySelector(':scope > [data-notice=pending]')?.remove();
  $('#threadReadHint').hidden=true;
}
function prepareThread(summary) {
  beginComposerDraft();
  setActiveTurnId('');
  state.active=summary;
  scheduleWatch();
  renderModels();
  setPlanMode(planOverrides.get(summary.id)===true);
  queue.clear();
  drafts.open('thread:' + summary.id);
  queue.refresh();
  state.composerMentions=[];
  state.turnWindow=null;
  clearConversationRuntime();
  state.changes.clear();
  resetReviewState();
  closeComposerAutocomplete();
  renderContextTray();
  renderContextUsage();
  $('#conversation').replaceChildren();
}
function paintReadHistory(thread,root){
  // When a live update beats the snapshot, keep its DOM, latest text and approvals.
  // Fill missing history, then put historical turns before newer, live-only turns.
  const alreadyLive=root.querySelector('.turn')?new Set(state.items.keys()):null;
  for(const turn of thread.turns||[])renderTurn(turn,root,alreadyLive);
  if(alreadyLive){
    const order=new Map((thread.turns||[]).map((turn,index)=>[turn.id,index]));
    const rank=node=>order.get(node.dataset.userTurnId||node.dataset.turnId)??Infinity;
    const nodes=[...root.children],sorted=[...nodes].sort((a,b)=>rank(a)-rank(b));
    let cursor=root.firstElementChild;
    for(const node of sorted){if(node===cursor)cursor=cursor.nextElementSibling;else root.insertBefore(node,cursor)}
  }
  if(!root.children.length)root.append(conversationNotice('No conversation history loaded. Send a message to continue.','empty'));
  if(!alreadyLive){
    const latest=thread.turns?.at(-1);
    syncTurnRuntime(latest);
    if(latest)activeThreadSyncSignature=JSON.stringify(latest);
  }
}

function historyResult(page) {
  return {turns:page.data.slice().reverse(),nextCursor:page.nextCursor,
    base:{turn:page.data[0],stamp:page.stamp,revision:page.revision},page};
}
async function historyPage(threadId, cursor = null, cached=null) {
  if(historyEnabled()){
    let page=await readHistory({op:'page',threadId,cursor,stamp:cached?.stamp});
    if(page.unchanged){
      if(cached?.stamp && page.stamp===cached.stamp)
        return historyResult({...cached,nextCursor:page.nextCursor});
      // A bad preview can invalidate this cache while validation is in flight.
      page=await readHistory({op:'page',threadId,cursor});
    }
    if(!Array.isArray(page.data))throw new Error('Invalid conversation page');
    return historyResult(page);
  }
  const page = await rpc('thread/turns/list', {
    threadId, cursor, limit: DEFAULT_TURN_PAGE_SIZE, sortDirection: 'desc', itemsView: 'full'
  });
  if (!Array.isArray(page.data) || (page.nextCursor && page.nextCursor === cursor)) {
    throw new Error('Invalid conversation page');
  }
  return { turns: page.data.slice().reverse(), nextCursor: page.nextCursor };
}

// Paint a non-interactive preview while the server validates the page.
// Detached preview nodes never own chat actions, turn IDs or draft state.
function showCachedHistory(root,page){
  const preview=document.createElement('div');
  const answers=new Map();
  preview.inert=true;
  preview.className='history-preview';
  preview.dataset.notice='pending';
  for(const turn of page.data.slice().reverse()){
    for(const item of turn.items){
      const user=item.type==='userMessage';
      if(!user && item.type!=='agentMessage')continue;
      const row=document.createElement('article');
      row.className=user?'turn user-turn':'turn assistant-turn native-turn-timeline';
      const body=document.createElement('div');
      body.className=user?'user-message':'message-text';
      if(user){
        // Question replies also update the visibility of their parent turn.
        row.append(body);
        const content=userInputParts(item.content);
        const reply=parseQuestionReply(content.text);
        if(reply)renderQuestionReply(body,reply,answers,item.id??row);
        else body.textContent=content.text;
        if(content.images.length){
          const gallery=document.createElement('div');
          gallery.className=content.text?'user-images with-caption':'user-images';
          for(const part of content.images)gallery.append(imageButton(part,t('Image')));
          body.prepend(gallery);
        }
      }else{
        row.innerHTML='<div class="turn-final-slot"><div class="assistant-response"></div></div>';
        body.innerHTML=renderAssistantMarkdown(agentMessageText(item),{cwd:state.active?.cwd,t});
        row.querySelector('.assistant-response').append(body);
      }
      preview.append(row);
    }
  }
  root.replaceChildren(preview);
  root.scrollTop=root.scrollHeight;
}
async function readOpeningPage(threadId,cached) {
  const [metadata, page] = await Promise.all([
    rpc('thread/read', {threadId, includeTurns: false}),
    historyPage(threadId,null,cached).catch(error => {
      if (historyEnabled() || error.silentTransportSwitch) throw error;
      return null;
    })
  ]);
  if (!page?.turns.length && metadata.thread.turns?.length) return metadata;
  if (!page) return rpc('thread/read', {threadId, includeTurns: true});
  return {thread: {...metadata.thread, turns: page.turns}, nextCursor:page.nextCursor,base:page.base,page:page.page};
}

function addHistoryControl(threadId, cursor) {
  if (!cursor) return;
  const button = document.createElement('button');
  button.className = 'load-older';
  button.type = 'button';
  const history = {threadId, cursor, button, controls: [button], retryRequired: false};
  state.turnWindow = history;
  $('#conversation').prepend(button);
  for (const target of ['#changeList', '#sideTaskList', '#summarySideTasks']) {
    const notice = document.createElement('div');
    notice.className = 'history-scope';
    notice.innerHTML = '<span>Only loaded messages are included.</span><button type="button"></button>';
    history.controls.push(notice.querySelector('button'));
    $(target).before(notice);
  }
  for (const control of history.controls) control.onclick = () => loadOlderTurns(history);
  setHistoryLoading(history, false);
}

function setHistoryLoading(history, loading) {
  for (const control of history.controls) {
    control.disabled = loading;
    control.textContent = loading ? 'Loading earlier messages…' : 'Load earlier messages';
  }
}

function clearHistoryControls() {
  document.querySelectorAll('.history-scope').forEach(node => node.remove());
}

let historyAnchor = null;
function stopHistoryAnchor() {
  historyAnchor?.observer.disconnect();
  historyAnchor = null;
}

function preserveHistoryAnchor(root, anchor, images) {
  if (historyAnchor && root.scrollTop === historyAnchor.scrollTop) {
    for (const image of images) historyAnchor.observer.observe(image);
    return historyAnchor.restore;
  }
  stopHistoryAnchor();
  if (!anchor) return;
  const offset = () => anchor.getBoundingClientRect().top - root.getBoundingClientRect().top;
  const top = offset();
  const restore = () => {
    root.scrollTop += offset() - top;
    if (historyAnchor) historyAnchor.scrollTop = root.scrollTop;
  };
  if (images.length) {
    const observer = new ResizeObserver(() => {
      if (historyAnchor?.observer === observer && root.scrollTop === historyAnchor.scrollTop) restore();
    });
    historyAnchor = {observer, restore, scrollTop: root.scrollTop};
    for (const image of images) observer.observe(image);
  }
  return restore;
}

function prependHistory(turns, history, nextCursor) {
  const {button} = history;
  const root = $('#conversation'), anchor = button.nextElementSibling;
  const staging = document.createElement('div');
  staging.hidden = true;
  root.prepend(staging);
  const review = state.activeReview, newerReviews = state.turnDiffs;
  state.turnDiffs = new Map();
  const changes = new Map(state.changes), newerTasks = state.sideTasks;
  state.sideTasks = new Map();
  try {
    for (const turn of turns) renderTurn(turn, staging);
    const restore = preserveHistoryAnchor(root, anchor, staging.querySelectorAll('img'));
    button.after(...staging.childNodes);
    state.active.turns.unshift(...turns);
    history.cursor = nextCursor;
    if (!nextCursor) {
      button.remove();
      clearHistoryControls();
      state.turnWindow = null;
    }
    restore?.();
  } finally {
    staging.remove();
    for (const [path, change] of changes) state.changes.set(path, change);
    for (const [id, newer] of newerTasks) {
      const task = state.sideTasks.get(id);
      if (!task) state.sideTasks.set(id, newer);
      else {
        for (const [key, value] of Object.entries(newer)) {
          if (value !== '' && value != null) task[key] = value;
        }
      }
    }
    if (newerTasks.size) renderSideTasks();
    for (const [id, diff] of newerReviews) state.turnDiffs.set(id, diff);
    if (review) state.activeReview = review;
    renderChanges();
  }
}

async function loadOlderTurns(history) {
  const {threadId, cursor, button} = history;
  const current = () => state.turnWindow === history && threadId === state.active?.id;
  if (button.disabled || !current()) return;
  setHistoryLoading(history, true);
  try {
    const page = await historyPage(threadId, cursor);
    if (!current()) return;
    const known = new Set(state.active.turns.map(turn => turn.id));
    const older = page.turns.filter(turn => !known.has(turn.id) && !state.turns.has(turn.id));
    prependHistory(older, history, page.nextCursor);
    history.retryRequired = false;
  } catch (error) {
    if (!current()) return;
    history.retryRequired = true;
    if (!error.silentTransportSwitch) toast(t('Could not load earlier messages'));
  } finally {
    setHistoryLoading(history, false);
  }
}

let historyScrollTop = 0, readingHistory = false;
function nearConversationBottom(root) {
  return root.scrollHeight - root.scrollTop - root.clientHeight < 80;
}

function resumeFollowingBeforeUpdate() {
  if (readingHistory && nearConversationBottom($('#conversation'))) readingHistory = false;
}

$('#conversation').addEventListener('scroll', event => {
  const root = event.currentTarget, top = root.scrollTop;
  if (historyAnchor && top !== historyAnchor.scrollTop) stopHistoryAnchor();
  if (nearConversationBottom(root)) readingHistory = false;
  else if (top < historyScrollTop) readingHistory = true;
  if (top < historyScrollTop) stopOpeningFollow();
  const history = state.turnWindow;
  if (top < historyScrollTop && top < 240 && history && !history.retryRequired) void loadOlderTurns(history);
  historyScrollTop = top;
}, {passive: true});

function threadIsOpen(id, allowPending = false) {
  const root = $('#conversation');
  return state.active?.id === id && (allowPending || root.getAttribute('aria-busy') !== 'true')
    && !root.querySelector(':scope > [data-notice=error]');
}
async function openThread(id,fallbackSummary=null,source='user'){
  const restoring=source==='restore';
  setMobileSidebarOpen(false);
  if (source !== 'revert' && threadIsOpen(id, source !== 'notification')) return true;
  voice.leave();
  finishConversationRead();
  const navigationRequest=threadNavigationRequestGate.next();
  const listedSummary=state.threads.find(x=>x.id===id),summary=listedSummary||fallbackSummary;
  const deferred=Boolean(fallbackSummary&&!listedSummary),provisional=Boolean(!restoring&&!deferred&&summary);
  // Start the two history requests before project metadata, permissions and
  // draft/queue work can compete for the same connection.
  const cached=historyEnabled() && source!=='revert' && !deferred ? previews.read(id) : null;
  const opening=readOpeningPage(id,cached);
  const root=$('#conversation');
  if(!deferred){
    resetActiveThreadSync();
    mobileState("active",null);
    if(provisional){prepareThread(summary);renderHeader();syncSidebarSelection(true)}
    else {beginComposerDraft();setActiveTurnId('')}
  }
  const generation=activeThreadSyncGeneration;
  const isCurrent=()=>generation===activeThreadSyncGeneration&&threadNavigationRequestGate.isCurrent(navigationRequest);
  $('#threadReadHint').hidden=false;
  if(cached){
    try{showCachedHistory(root,cached)}
    catch{
      cached.stamp=null;
      previews.save(id,null);
      root.replaceChildren(conversationNotice('Loading conversation…','pending'));
    }
  }
  else if(source==='recent')root.replaceChildren(conversationNotice('Loading conversation…','pending'));
  beginPending(root,()=>{
    if(provisional&&!root.childElementCount)root.append(conversationNotice('Loading conversation…','pending'));
  });
  try{
    const previousUsage=state.tokenUsage.get(id);
    const result=await opening;
    if(!isCurrent())return false;
    const latest=state.threads.find(item=>item.id===id);
    const thread=withSidebarProject({...(latest??summary),...result.thread});
    if(latest&&latest!==listedSummary){
      thread.sidebarProject=latest.sidebarProject;
      thread.projectId=latest.projectId;
    }
    resetActiveThreadSync();
    if(!provisional)prepareThread(thread);
    state.active=thread;
    scheduleWatch();
    // A newer tokenUsage notification may have arrived while reading history.
    if(state.tokenUsage.get(id)===previousUsage&&contextUsageValue(thread.tokenUsage)){
      state.tokenUsage.set(id,thread.tokenUsage);
      renderContextUsage();
    }
    rememberActiveThread(thread.id);
    renderHeader(provisional && summary.cwd===thread.cwd && summary.projectless===thread.projectless);
    if(!state.threads.some(item=>item.id===id))renderThreads();
    if(!provisional)syncSidebarSelection(true);
    root.querySelector(':scope > [data-notice=pending]')?.remove();
    historyBase=result.base;
    if(result.page)previews.save(id,result.page);
    paintReadHistory(thread,root);
    renderPendingRequests();
    addHistoryControl(id,result.nextCursor);
    revealScene(root);
    scrollOpenedThreadToBottom();
    const runningPage=remoteRuntime(runtime) && historyBase?.revision && scopedConnection();
    scheduleActiveThreadSync(runningPage ? historyDelay(true) : historyBase?.stamp && !activeTurnId() ? historyDelay() : 0);
    void subscribeToLoadedThread(thread);
    return true;
  }catch(e){
    if(!isCurrent())return false;
    previews.save(id,null);
    if (restoring) {
      if (e?.silentTransportSwitch) return false;
      if (bridgeErrorCode(e) === THREAD_NOT_FOUND) rememberActiveThread(null);
      else mobileState('active',null);
      finishConversationRead();
      showEmpty();
      setMobileSidebarOpen(true);
      return false;
    }
    if(deferred){toast(e?.message||'Could not load side task');return false}
    if(!summary||state.active?.id!==id){
      if(!state.active)showEmpty();
      if(source==='notification' && state.connected && !e?.silentTransportSwitch)toast(t('Could not open this conversation'));
      return false;
    }
    if(root.querySelector('.turn'))toast('Could not load history. Send a message to start fresh.');
    else root.replaceChildren(conversationNotice('Could not load history. Send a message to start fresh.','error'));
    return false;
  }finally{
    if(isCurrent())finishConversationRead();
  }
}

function renderHeader(workspaceReady=false){const t=state.active;if(!t)return;$('#threadTitle').textContent=titleOf(t);if(t.projectless){state.projectless=true;state.workspaceContext=null;$('#projectName').textContent='Tasks';$('#projectPath').textContent='~';$('#threadPath').textContent='';renderSideFiles()}else{$('#threadPath').textContent=shortPath(t.cwd);if(!workspaceReady)setWorkspace(t.cwd||state.config.home)}syncProjectControl();refreshComposerPlaceholder();$('#threadSource').textContent=t.source||'local'}
function showEmpty(){const root=$('#conversation');if(root.querySelector('[data-notice=pending]')&&root.getAttribute('aria-busy')==='true')return;const project=state.projectless?null:(state.workspaceContext?.project||$('#projectName').textContent?.trim());root.innerHTML=`<div class="empty-state" id="emptyState">${codexInterfaceMark('empty-codex-mark')}<h1>${project?`What can I help with in ${escapeHtml(project)}?`:'What can I help?'}</h1></div>`}
function ensureTurnTimeline(turnId,root=$('#conversation')){
  let turn=state.turns.get(turnId);
  if(turn?.isConnected)return turn;
  turn=document.createElement('article');
  turn.className='turn assistant-turn native-turn-timeline';
  turn.dataset.turnId=turnId;
  turn.innerHTML=`<button type="button" class="worked-for-divider" data-worked-for-divider aria-expanded="false" hidden>
    ${icons.chevron}<span class="worked-label"></span><time hidden></time>
  </button><div class="assistant-body"><div class="turn-event-stream"></div></div><div class="turn-final-slot"></div>`;
  const divider=turn.querySelector('[data-worked-for-divider]');
  const stream=turn.querySelector('.turn-event-stream');
  stream.id='turn-process-'+turnId;
  divider.setAttribute('aria-controls',stream.id);
  divider.onclick=async()=>{
    // Opening a long process should leave the disclosure in sight, even just
    // after navigation while the timeline still follows late-loading images.
    stopOpeningFollow();
    const open=divider.getAttribute('aria-expanded')!=='true';
    if(open && processes.has(turnId) && !await fetchProcess(turnId))return;
    divider.setAttribute('aria-expanded',String(open));
    scheduleWatch();
    readingHistory=!nearConversationBottom($('#conversation'));
  };
  root.append(turn);
  state.turns.set(turnId,turn);
  state.dividers.set(turnId,divider);
  return turn;
}
function formatWorkedDuration(durationMs){
  if(!Number.isFinite(durationMs)||durationMs<0)return null;
  const seconds=Math.floor(durationMs/1000);
  if(!seconds)return '<1s';
  if(seconds<60)return seconds+'s';
  const minutes=Math.floor(seconds/60),rest=seconds%60;
  return rest?`${minutes}m ${rest}s`:`${minutes}m`;
}
function syncTurnProgress(turnId,snapshot){
  const turn=state.turns.get(turnId),divider=state.dividers.get(turnId);
  if(!turn||!divider)return;
  if(snapshot){
    const start=snapshot.startedAtMs??(Number.isFinite(snapshot.startedAt)?snapshot.startedAt*1000:null);
    if(Number.isFinite(start))turn.dataset.startedAtMs=String(start);
    const end=snapshot.completedAtMs??(Number.isFinite(snapshot.completedAt)?snapshot.completedAt*1000:null);
    if(Number.isFinite(snapshot.durationMs))turn.dataset.durationMs=String(snapshot.durationMs);
    else if(Number.isFinite(end)&&turn.dataset.startedAtMs&&!turn.dataset.durationMs)
      turn.dataset.durationMs=String(Math.max(0,end-Number(turn.dataset.startedAtMs)));
    const clock=divider.querySelector('time');
    if(Number.isFinite(end)&&clock.dataset.ms!==String(end)){
      const date=new Date(end);
      if(Number.isFinite(date.getTime())){
        clock.dataset.ms=String(end);
        clock.dateTime=date.toISOString();
        clock.textContent=String(date.getHours()).padStart(2,'0')+':'+String(date.getMinutes()).padStart(2,'0');
        clock.hidden=false;
      }
    }
    if(snapshot.status)turn.dataset.status=snapshot.status;
    if(snapshot.status && snapshot.status!=='inProgress'){
      for(const row of turn.querySelectorAll('.context-compaction[data-active]')){
        finishCompaction(row,snapshot.status==='completed');
      }
      const unconfirmed=turn.querySelectorAll('.user-turn[data-pending-steer]');
      for(const bubble of unconfirmed){
        state.items.delete(bubble.dataset.pendingSteer);
        bubble.remove();
      }
      if(unconfirmed.length)toast(t('Steer unconfirmed. Check the conversation before resending.'),5200);
    }
  }
  // A final answer can start streaming long before the turn actually finishes.
  // A later snapshot must not undo the user's choice to expand a finished turn.
  if(turn.dataset.status!=='completed'){
    if(!divider.hidden)divider.hidden=true;
    return;
  }
  const process=turn.querySelector('.turn-event-stream > :is(.activity-group,.context-compaction,.assistant-commentary:not([hidden]))');
  const final=turn.querySelector('.turn-final-slot .message-text:not(:empty)');
  const hidden=!((process||processes.has(turnId))&&final);
  if(divider.hidden!==hidden)divider.hidden=hidden;
  if(divider.hidden)return;
  const duration=formatWorkedDuration(Number(turn.dataset.durationMs));
  const label=divider.querySelector('.worked-label');
  const text=duration?`Worked for ${duration}`:'Worked';
  if(label.dataset.source!==text){label.dataset.source=text;label.textContent=text}
}
function orderChildren(parent,nodes,paired=false){
  let cursor=parent.firstElementChild;
  for(const node of nodes){
    while(cursor&&!nodes.has(cursor))cursor=cursor.nextElementSibling;
    if(cursor===node)cursor=cursor.nextElementSibling;
    else if(cursor)cursor.before(...(paired?[node,node.nextElementSibling]:[node]));
  }
}
function reconcileTurnStream(turnId,stream,events,changed){
  const blocks=new Set(),groups=new Map();
  let previous,group;
  for(const el of events){
    if(el.parentElement===stream){
      blocks.add(el);
      previous=null;
      continue;
    }
    const source=el.closest('[data-agent-activity-group]');
    if(!source||source.parentElement!==stream)continue;
    if(source!==previous){
      group=blocks.has(source)?createActivityGroup(stream,el.dataset.itemId):source;
      blocks.add(group);
      groups.set(group,new Set());
      previous=source;
    }
    if(group!==source){
      group.querySelector('.activity-items').append(el,el.nextElementSibling);
      changed.add(source);
      changed.add(group);
    }
    groups.get(group).add(el);
  }
  for(const [activity,rows] of groups){
    const box=activity.querySelector('.activity-items');
    if([...rows].some((row,i)=>box.children[2*i]!==row))changed.add(activity);
    orderChildren(box,rows,true);
  }
  orderChildren(stream,blocks);
  if(stream.lastElementChild?.matches('[data-agent-activity-group]'))state.activities.set(turnId,stream.lastElementChild);
}
async function fetchProcess(turnId){
  const process=processes.get(turnId);
  if(!process)return true;
  if(process.pending)return process.pending;
  const threadId=state.active.id,divider=state.dividers.get(turnId);
  divider.setAttribute('aria-busy','true');
  process.pending=(async()=>{
    try{
      const {turn}=await readHistory({op:'detail',threadId,turnId,cursor:process.cursor});
      if(processes.get(turnId)!==process || threadId!==state.active?.id)return false;
      if(turn?.id!==turnId || !Array.isArray(turn.items))throw new Error();
      const review=state.activeReview, tasks=state.sideTasks;
      state.sideTasks=new Map(tasks);
      try{
        renderTurn(turn);
        processes.delete(turnId);
      }finally{
        // Reading older work must not take over the latest review or task list.
        state.sideTasks=tasks;
        renderSideTasks();
        if(review && review.turnId!==turnId){state.activeReview=review;renderChanges()}
      }
      return true;
    }catch{
      if(processes.get(turnId)===process)toast(t('Could not load task details. Try again.'));
      return false;
    }finally{
      process.pending=null;
      divider.removeAttribute('aria-busy');
    }
  })();
  return process.pending;
}
function renderTurn(turn,root=$('#conversation'),preserveItems=null){
  const stream=state.turns.get(turn.id)?.querySelector('.turn-event-stream');
  const events=stream?new Set():null;
  // A running stream may have missed the last few events before completion.
  // Expanding its summary must still load the canonical process.
  if(turn.process){
    if(!processes.has(turn.id))processes.set(turn.id,turn.process);
    if(turn.process.files)$('#reviewTab').hidden=false;
    for(const item of turn.process.sideTasks)updateSideTasks(item);
    if(turn.process.automations.length)state.activityItems.set(turn.id,new Map(turn.process.automations.map(item=>[item.id,item])));
  }
  // A snapshot can contain hundreds of commands. Compute summaries and
  // review diffs only once after the final ordering is known.
  const batch={groups:new Set(), files:false};
  root.querySelector('#emptyState')?.remove();
  root.querySelector(':scope > [data-notice]')?.remove();
  // Codex can continue a turn after emitting final_answer. Only a trailing
  // answer belongs outside the collapsible, chronological event stream.
  const items=turn.items||[];
  const last=items.findLastIndex(item=>item.type!=='reasoning'||activityOutput(item));
  for(const [index,raw] of items.entries()){
    const item=index<last && raw.type==='agentMessage' ? {...raw,phase:'commentary'} : raw;
    if(preserveItems?.has(item.id))continue;
    const steering=index>0||String(item.legacyId??item.id).startsWith('host-user-');
    const el=upsertItem(item,turn.id,root,false,steering,batch);
    // Only the opening prompt can use the start of a legacy turn.
    if (!steering && item.type === 'userMessage' && !el.querySelector('time')) {
      setMessageTime(el, turn.startedAtMs ?? (Number.isFinite(turn.startedAt) ? turn.startedAt * 1000 : null));
    }
    if(el)events?.add(el);
  }
  syncAsyncQuestions(turn.id, turn.status==='inProgress');
  if(stream&&!preserveItems)reconcileTurnStream(turn.id,stream,events,batch.groups);
  for(const group of batch.groups)if(group.parentElement)updateActivitySummary(group);
  if(batch.files)syncTurnReviewFromItems(turn.id)
  syncTurnProgress(turn.id,turn);
}
const renderedInputs = new WeakMap();
// Wait until history pages and live events have settled into display order.
// The raw inputs stay associated with their turns, including tool results.
let voiceRefreshPending = false;
function scheduleVoiceRefresh() {
  if (voiceRefreshPending) return;
  voiceRefreshPending = true;
  queueMicrotask(() => {
    voiceRefreshPending = false;
    const root = $('#conversation');
    let previous;
    for (const el of root.querySelectorAll('[data-user-turn-id]')) {
      const input = renderedInputs.get(el);
      if (input?.voice === 'ended') { previous = null; continue; }
      const followup = Boolean(input?.voice === 'followup' && previous?.voice && previous.text === input.text);
      previous = input;
      if (el.classList.contains('voice-continuation') === followup) continue;
      const body = el.querySelector('.user-message, .voice-continuation-label');
      el.classList.toggle('voice-continuation', followup);
      el.classList.toggle('user-turn', !followup);
      body.className = followup ? 'voice-continuation-label' : 'user-message';
      body.textContent = followup ? t('Voice assistant continued') : input.text;
      historyActions.decorate(el, el.dataset.userTurnId, followup ? {text:'',images:[]} : input,
        !followup && el.parentElement === root);
    }
  });
}
function renderVoiceEnd(body, transcript) {
  if (!transcript.length) { body.textContent = t('Voice call ended'); return; }
  const details = document.createElement('details');
  details.open = !!body.querySelector('details[open]');
  const summary = document.createElement('summary');
  summary.textContent = t('Voice call ended') + ' · ' + t('View transcript');
  details.append(summary);
  for (const line of transcript) {
    const row = document.createElement('p'), name = document.createElement('strong');
    name.textContent = line.role === 'user' ? t('You') : 'Codex';
    row.append(name, '  ', line.text);
    details.append(row);
  }
  body.replaceChildren(details);
}
function renderMessageTime(node, date, now) {
  const {short,full} = formatMessageTime(date, now, t('Yesterday'));
  if (node.textContent !== short) node.textContent = short;
  if (node.title !== full) node.title = full;
}
function setMessageTime(el, ms) {
  if (!Number.isFinite(ms)) return;
  let node = el.querySelector('time');
  if (node && Date.parse(node.dateTime) === ms) return;
  const date = new Date(ms);
  if (!Number.isFinite(date.getTime())) return;
  if (!node) {
    node = document.createElement('time');
    node.className = 'user-message-time';
    node.dataset.i18nIgnore = '';
    const meta = el.querySelector(".user-message-meta");
    if (meta) meta.prepend(node); else el.append(node);
  }
  node.dateTime = date.toISOString();
  renderMessageTime(node, date, new Date());
}
let messageDateTimer;
function refreshMessageTimes() {
  const now = new Date();
  for (const node of $('#conversation').querySelectorAll('.user-message-time')) {
    renderMessageTime(node, new Date(node.dateTime), now);
  }
  clearTimeout(messageDateTimer);
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  messageDateTimer = setTimeout(refreshMessageTimes, midnight.getTime() - now.getTime());
}
function sameInput(a, b) {
  return a?.text === b.text && a.images.length === b.images.length &&
    a.images.every((part,i)=>part.path === b.images[i].path && part.url === b.images[i].url);
}
function previewSteer(turnId,{input,clientUserMessageId,id}){
  const key='local-'+(clientUserMessageId||id);
  const bubble=upsertItem({type:'userMessage',id:key,content:input,startedAtMs:Date.now()},
    turnId,$('#conversation'),true,true);
  bubble.dataset.pendingSteer=key;
  const status=document.createElement('span');
  status.className='steer-status';
  status.setAttribute('role','status');
  bubble.append(status);
  refreshWorkingIndicator(state.turns.get(turnId));
  scrollBottom();
  // A notification can confirm the message even before the RPC returns.
  return ()=>{
    if(state.items.get(key)!==bubble)return;
    state.items.delete(key);
    bubble.remove();
  };
}
async function steerTurn(threadId, expectedTurnId, input, clientUserMessageId = newMessageId()) {
  const rollback = previewSteer(expectedTurnId, {input, clientUserMessageId});
  try {
    await rpc('turn/steer', {threadId, expectedTurnId, input, clientUserMessageId});
  } catch (error) {
    rollback();
    throw error;
  }
}
function claimOptimisticUser(item,root,turnId) {
  if (String(item.id).startsWith('local-')) return null;
  const content = userInputParts(item.content);
  const candidates = [...root.querySelectorAll('.user-turn[data-optimistic-user="true"]')];
  const clientId = item.clientId || item.client_id;
  const el = clientId ? state.items.get('local-' + clientId) :
    candidates.find(node => (!node.dataset.pendingSteer || node.dataset.userTurnId===turnId) &&
      sameInput(renderedInputs.get(node),content));
  if (!el) return null;
  for (const [id,node] of state.items) if (node === el) state.items.delete(id);
  delete el.dataset.optimisticUser;
  delete el.dataset.pendingSteer;
  el.querySelector('.steer-status')?.remove();
  state.items.set(item.id,el);
  return el;
}
function placeUserMessage(el,turnId,root,steering){
  const timeline=state.turns.get(turnId);
  const inStream=steering??Boolean(root.querySelector(`[data-user-turn-id="${CSS.escape(turnId)}"]`)
    ||timeline?.querySelector('.turn-event-stream > *, .turn-final-slot > *'));
  el.dataset.userTurnId=turnId;
  if(inStream){
    ensureTurnTimeline(turnId,root).querySelector('.turn-event-stream').append(el);
  }else if(timeline?.isConnected){
    root.insertBefore(el,timeline);
  }else{
    root.append(el);
  }
}
function agentMessageIdFamily(id){const value=String(id||'');return /^item[-_]/.test(value)?'app':/^(?:msg_|host-message-)/.test(value)?'rollout':''}
function claimEquivalentAgentMessage(item,turnId){const family=agentMessageIdFamily(item.id);if(!family)return null;const text=agentMessageText(item,''),commentary=item.phase==='commentary';for(const[id,node]of state.items){if(agentMessageIdFamily(id)===family||node.closest('[data-turn-id]')?.dataset.turnId!==turnId)continue;const body=node.querySelector('.message-text'),existingCommentary=node.dataset.localConversationCommentary!==undefined;if(existingCommentary===commentary&&body?.dataset.raw===text){state.items.set(item.id,node);return node}}return null}
function placeAgentMessage(el,item,timeline){const commentary=item.phase==='commentary',slot=timeline.querySelector(commentary?'.turn-event-stream':'.turn-final-slot');el.className=commentary?'assistant-response assistant-commentary':'assistant-response';if(commentary){delete el.dataset.localConversationFinalAssistant;el.dataset.localConversationCommentary=''}else{delete el.dataset.localConversationCommentary;el.dataset.localConversationFinalAssistant=''}if(el.parentElement!==slot)slot.append(el)}
function imageCwd(item={}){return item.cwd||state.active?.cwd||state.config.defaultCwd||'.'}
function sideTaskStatus(item,threadId){const agent=item.agentsStates?.[threadId];if(agent?.status)return agent.status;if(item.type==='subAgentActivity')return item.kind==='interrupted'?'interrupted':'running';return item.status==='failed'?'errored':item.status==='completed'?'completed':'running'}
function updateSideTasks(item){if(item.type==='collabAgentToolCall'){for(const threadId of item.receiverThreadIds||[]){const previous=state.sideTasks.get(threadId)||{};state.sideTasks.set(threadId,{...previous,threadId,prompt:item.prompt||previous.prompt||'',model:item.model||previous.model||'',reasoningEffort:item.reasoningEffort||previous.reasoningEffort||'',status:sideTaskStatus(item,threadId),message:item.agentsStates?.[threadId]?.message||previous.message||''})}}else if(item.type==='subAgentActivity'){const previous=state.sideTasks.get(item.agentThreadId)||{};state.sideTasks.set(item.agentThreadId,{...previous,threadId:item.agentThreadId,agentPath:item.agentPath||previous.agentPath||'',status:sideTaskStatus(item,item.agentThreadId)})}renderSideTasks()}
function renderSideTasks(){const list=$('#sideTaskList');if(!list)return;list.innerHTML='';for(const task of state.sideTasks.values()){const button=document.createElement('button');button.type='button';button.className='side-task-card';button.dataset.threadId=task.threadId;button.innerHTML=`${codexIcon('messageSquare')}<span class="side-task-copy"><strong>${escapeHtml(task.agentPath||task.model||'Side task')}</strong><small>${escapeHtml(task.message||task.prompt||task.threadId)}</small></span><span class="side-task-status ${escapeHtml(task.status||'running')}">${escapeHtml(task.status||'running')}</span>`;button.onclick=async()=>{button.disabled=true;button.setAttribute('aria-busy','true');await openThread(task.threadId,{id:task.threadId,name:task.agentPath||task.model||'Side task',preview:task.prompt||task.message||'',cwd:state.active?.cwd||state.config.defaultCwd,source:'local',sideTask:true});if(button.isConnected){button.disabled=false;button.removeAttribute('aria-busy')}};list.append(button)}if(!state.sideTasks.size)list.innerHTML='<div class="side-task-empty">Side tasks started by this chat will appear here.</div>';const summary=$('#summarySideTasks');if(summary)summary.textContent=state.sideTasks.size?`${state.sideTasks.size} side task${state.sideTasks.size===1?'':'s'}`:'No side tasks'}
function syncAsyncQuestions(turnId,active=turnId===activeTurnId()){
  const turn=state.turns.get(turnId);
  if(!turn)return;
  for(const card of turn.querySelectorAll('form[data-question-ids]')){
    const ids=JSON.parse(card.dataset.questionIds);
    const resolved=ids.every(id=>answeredQuestions.has(id))||card.dataset.sent==='true';
    const disabled=resolved||!active;
    for(const field of card.querySelectorAll('fieldset'))field.disabled=disabled;
    const button=card.querySelector('button');
    button.hidden=disabled;
    card.hidden=resolved;
    card.closest('.assistant-response').hidden=resolved;
  }
}
function finishCompaction(row,completed){
  delete row.dataset.active;
  row.textContent=t(completed?'Context compacted':'Context compaction stopped');
}
function upsertCompaction(item,turnId,root,live){
  const turn=ensureTurnTimeline(turnId,root);
  let row=state.items.get(item.id);
  // Timing-only snapshots can arrive between the start and finish notifications.
  const active=item.status==='inProgress'||(!item.status && item.completedAtMs==null &&
    (item.startedAtMs!=null || row?.hasAttribute('data-active')));
  if(!row){
    row=document.createElement('div');
    row.className='context-compaction';
    turn.querySelector('.turn-event-stream').append(row);
    state.items.set(item.id,row);
    if(active){
      row.dataset.active='';
      row.textContent=t('Compacting context…');
    }
  }
  if(!active)finishCompaction(row,!item.status||item.status==='completed');
  if(live){
    refreshWorkingIndicator(turn);
    scrollBottom();
  }
  return row;
}
const taskCards = automationCards(rpc,t,toast,() => schedules.refresh());
const schedules = scheduledTasks(rpc,t,taskCards.refreshVisible);
function paintAssistant(body, text, turnId, cwd, extra=''){
  const html=renderAssistantMarkdown(text,{cwd,activities:state.activityItems.get(turnId),t});
  paintMessage(body,html+extra,html.includes('data-mermaid') ? node=>renderDiagrams(node,t,scrollBottom) : null);
  if(html.includes('data-automation-id'))taskCards.observe(body,turnId);
}
function upsertItem(item,turnId,root=$('#conversation'),live=true,steering,batch){
  if(item.type==='reasoning'){
    const previous=state.activityItems.get(turnId)?.get(String(item.id));
    item={...item,
      summary:joinActivityText(item.summary).trim()?item.summary:previous?.summary,
      content:joinActivityText(item.content).trim()?item.content:previous?.content,
    };
    // A start may never get a matching completion. Leave progress to the
    // turn indicator until there is text to show, including during replay.
    if(!activityOutput(item))return;
  }
  if(!batch){
    root.querySelector('#emptyState')?.remove();
    root.querySelector(':scope > [data-notice]')?.remove();
  }
  // Resolve aliases before deciding whether this is a later event. The same
  // final message can arrive under different app-server and rollout IDs.
  if(item.type==='agentMessage' && !state.items.has(item.id))claimEquivalentAgentMessage(item,turnId);
  if(live && !state.items.has(item.id) && !state.activityItems.get(turnId)?.has(String(item.id))){
    const timeline=state.turns.get(turnId);
    const answer=timeline?.querySelector('.turn-final-slot > .assistant-response');
    if(answer){
      answer.dataset.continued='';
      placeAgentMessage(answer,{phase:'commentary'},timeline);
    }
  }
  if(item.type==='contextCompaction')return upsertCompaction(item,turnId,root,live);
  let el=state.items.get(item.id),row;
  if(item.type==='userMessage'&&item.legacyId){
    const legacy=state.items.get(item.legacyId);
    if(legacy?.dataset.userTurnId===turnId){
      if(el&&el!==legacy)el.remove();
      state.items.delete(item.legacyId);
      state.items.set(item.id,legacy);
      el=legacy;
    }
  }
  if(!el&&item.type==='userMessage'){
    el=claimOptimisticUser(item,root,turnId);
    if(el)el.dataset.userTurnId=turnId;
  }
  if(!el){
    if(item.type==='userMessage'){el=document.createElement('article');el.className='turn user-turn';if(String(item.id).startsWith('local-'))el.dataset.optimisticUser='true';el.innerHTML='<div class="user-message"></div>';placeUserMessage(el,turnId,root,steering)}
    else if(item.type==='agentMessage'){const timeline=ensureTurnTimeline(turnId,root);el=document.createElement('div');el.innerHTML='<div class="message-text"></div>';placeAgentMessage(el,item,timeline)}
    else if(item.type==='imageGeneration'){const timeline=ensureTurnTimeline(turnId,root);el=document.createElement('div');el.className='assistant-generated-image';timeline.querySelector('.turn-event-stream').append(el)}
    else if(['commandExecution','fileChange','mcpToolCall','dynamicToolCall','collabAgentToolCall','subAgentActivity','webSearch','reasoning','plan','imageView'].includes(item.type)){const id=activityItemId(item);el=ensureActivity(turnId,root,id,item.type==='imageView'||item.type==='reasoning');row=addActivity(item,el,id,batch)}
    else return;
    if(item.type==='userMessage'||item.type==='agentMessage'||item.type==='imageGeneration')state.items.set(item.id,el);
  }
  if(item.type==='userMessage'){
    if(steering!==undefined&&steering!==(el.parentElement!==root))placeUserMessage(el,turnId,root,steering);
    const body = el.querySelector('.user-message, .voice-continuation-label, .voice-ended-label'), content = userInputParts(item.content);
    if (content.voice === 'ended') {
      el.classList.remove('user-turn','voice-continuation');
      el.classList.add('voice-ended');
      body.className = 'voice-ended-label';
      if (JSON.stringify(renderedInputs.get(el)?.transcript) !== JSON.stringify(content.transcript))
        renderVoiceEnd(body, content.transcript);
      renderedInputs.set(el, content);
      historyActions.decorate(el, turnId, content, false);
      setMessageTime(el, item.startedAtMs ?? item.completedAtMs);
      if (live) scrollBottom();
      return el;
    }
    if (el.classList.contains('voice-ended')) {
      el.classList.remove('voice-ended');
      el.classList.add('user-turn');
      body.className = 'user-message';
      renderedInputs.delete(el);
    }
    if (content.voice || renderedInputs.get(el)?.voice) scheduleVoiceRefresh();
    const reply = parseQuestionReply(content.text);
    if (reply) {
      renderQuestionReply(body,reply,el.dataset.optimisticUser ? new Map() : answeredQuestions,item.id);
      syncAsyncQuestions(turnId);
    } else if (!el.classList.contains('voice-continuation') && !sameInput(renderedInputs.get(el), content)) {
      body.textContent = content.text;
      if (content.images.length) {
        const gallery = document.createElement('div');
        gallery.className = content.text ? 'user-images with-caption' : 'user-images';
        for (const part of content.images) gallery.append(imageButton(part, t('Image')));
        body.prepend(gallery);
      }
    }
    renderedInputs.set(el, content);
    if (!reply && !el.classList.contains('voice-continuation')) historyActions.decorate(el, turnId, content, el.parentElement === root && !el.dataset.pendingSteer);
    setMessageTime(el, item.startedAtMs ?? item.completedAtMs);
  }
  const questions=item.type==='agentMessage'&&asyncQuestions(item);
  if(questions){
    const timeline=ensureTurnTimeline(turnId,root);
    placeAgentMessage(el,{phase:'commentary'},timeline);
    const body=el.querySelector('.message-text');
    if(!body.dataset.asyncQuestion){
      body.dataset.asyncQuestion=item.id;
      body.replaceChildren();
      const card=questionForm(questions,t,async result=>{
        if(!body.isConnected||turnId!==activeTurnId())return;
        const threadId=state.active.id;
        const input=[{type:'text',text:formatQuestionReply(questions,result)}];
        try{
          await steerTurn(threadId,turnId,input);
          if(!body.isConnected||threadId!==state.active?.id)return;
          card.dataset.sent='true';
          syncAsyncQuestions(turnId);
          refreshWorkingIndicator(timeline);
          scheduleActiveThreadSync(0);
        }catch(error){toast(t(threadInputErrorMessage(error)),5200)}
      });
      card.dataset.questionIds=JSON.stringify(questions.map(q=>q.id));
      body.append(card);
    }
    syncAsyncQuestions(turnId);
  }else if(item.type==='agentMessage'){const timeline=ensureTurnTimeline(turnId,root),body=el.querySelector('.message-text'),text=agentMessageText(item,body.dataset.raw??''),cwd=imageCwd(item);placeAgentMessage(el,live && el.hasAttribute('data-continued') ? {phase:'commentary'} : item,timeline);body.dataset.raw=text;paintAssistant(body,text,turnId,cwd,renderItemImages(item,{cwd,className:'message-image-grid structured-message-images',excludeText:text}));syncTurnProgress(turnId)}
  if(item.type==='imageGeneration'){const html=renderItemImages(item,{cwd:imageCwd(item),className:'generated-image-grid'});el.innerHTML=html||`<div class="generated-image-pending ${item.status==='inProgress'?'loading-shimmer':''}">${item.status==='failed'?'Image generation failed':'Generating image'}</div>`}
  if(item.type==='fileChange'){for(const ch of item.changes||[]){const path=ch.path||ch.filePath||'Changed file';state.changes.set(path,ch)}if(batch)batch.files=true;else syncTurnReviewFromItems(turnId)}
  if(item.type==='collabAgentToolCall'||item.type==='subAgentActivity')updateSideTasks(item)
  if(live){
    if(row||questions)refreshWorkingIndicator(state.turns.get(turnId));
    scrollBottom();
  }
  return row||el;
}
function activityGroupExpansionKey(activity){const threadId=state.active?.id,turnId=activity.closest('[data-turn-id]')?.dataset.turnId,anchor=activity.dataset.activityGroupAnchor;return threadId&&turnId&&anchor?`codex-webui-activity-group:${threadId}:${turnId}:${anchor}`:null}
function savedActivityGroupExpansion(activity){const key=activityGroupExpansionKey(activity),saved=key&&preferences.getItem(key);return saved==='open'?true:saved==='closed'?false:null}
function setActivityGroupOpen(activity,open,persist=false){
  if(persist || activity.querySelector('[data-command].expanded'))scheduleWatch();
  if(open) {
    const items=state.activityItems.get(activity.closest('[data-turn-id]')?.dataset.turnId);
    for(const row of activity.querySelectorAll('.deferred-activity')){
      const item=items?.get(row.dataset.itemId);
      if(item)paintActivityRow(row,item,summarizeActivity(item));
    }
  }
  const button=activity.querySelector('.activity-summary'),items=activity.querySelector('.activity-items');button.setAttribute('aria-expanded',String(open));button.classList.toggle('open',open);items.classList.toggle('open',open);if(persist&&open)revealScene(items);if(persist&&!activity.classList.contains('single')){const key=activityGroupExpansionKey(activity);if(key)preferences.setItem(key,open?'open':'closed')}}
function createActivityGroup(stream,itemId,standalone=false){
  const activity=document.createElement('div');
  activity.className='activity-group active';
  activity.dataset.agentActivityGroup='';
  activity.dataset.activityGroupAnchor=String(itemId||'activity');
  if(standalone)activity.dataset.standalone='true';
  activity.innerHTML=`<button type="button" class="activity-summary open" data-i18n-ignore>${icons.chevron}<span class="activity-summary-count"></span><span class="activity-summary-failed"></span><span class="activity-summary-copy"></span></button><div class="activity-items open"></div>`;
  activity.querySelector('.activity-summary').onclick=()=>setActivityGroupOpen(activity,!activity.querySelector('.activity-summary').classList.contains('open'),true);
  stream.append(activity);
  return activity;
}
function canGroupActivity(node) {
  return node?.matches('[data-agent-activity-group]:not([data-standalone])') && !node.querySelector('.approval-card');
}
function ensureActivity(turnId, root, itemId, standalone=false) {
  const turn = ensureTurnTimeline(turnId, root), stream = turn.querySelector('.turn-event-stream');
  const existing = itemId && state.activityItems.get(turnId)?.has(itemId) && turn.querySelector(`[data-item-id="${CSS.escape(String(itemId))}"]`)?.closest('[data-agent-activity-group]');
  if (existing) return existing;
  // Use the last visible block, never a cached group that may have been removed.
  const tail = stream.lastElementChild;
  const activity = !standalone && canGroupActivity(tail) ? tail : createActivityGroup(stream, itemId, standalone);
  state.activities.set(turnId, activity);
  return activity;
}
function joinActivityText(value){if(typeof value==='string')return value;if(Array.isArray(value))return value.filter(part=>typeof part==='string').join('\n');return''}
function activityOutput(item){if(item.type==='reasoning')return joinActivityText(item.summary).trim()||joinActivityText(item.content).trim();const output=item.aggregatedOutput??item.output?.aggregatedOutput??item.output;if(typeof output==='string')return output;if(Array.isArray(output))return output.join('\n');return joinActivityText(item.content)||(item.result?JSON.stringify(item.result,null,2):'')}
function commandText(item){return item.command||(item.commandActions||[]).map(action=>action?.command).filter(Boolean).join('\n')||''}
function commandExitCode(item){return item.exitCode??item.output?.exitCode}
function commandFooter(item,data){if(data.active)return{label:'',icon:''};if(item.executionStatus==='interrupted'||item.status==='interrupted'||item.status==='cancelled')return{label:'Stopped',icon:''};const exitCode=commandExitCode(item);if(data.tone==='error')return{label:exitCode==null?'Failed':`Exit code ${exitCode}`,icon:''};return{label:'Success',icon:icons.check}}
function renderCommandShell(out,item,data){if(out.dataset.outputKind!=='command'){out.dataset.outputKind='command';out.className='activity-output command-shell-wrap';out.innerHTML='<div class="command-shell"><div class="command-shell-body"><div class="command-shell-command"><span aria-hidden="true">$</span><code></code></div><div class="command-shell-output"><pre></pre></div></div><div class="command-shell-footer"></div></div>'}const output=activityOutput(item),pre=out.querySelector('.command-shell-output pre'),footer=commandFooter(item,data);out.querySelector('.command-shell-command code').textContent=commandText(item);pre.textContent=output||(data.active?'':'No output');pre.classList.toggle('empty',!output);out.querySelector('.command-shell-footer').innerHTML=`${footer.icon}<span>${footer.label}</span>`}
function inlineFileChangeDiff(change){const raw=unifiedDiffFromFileChanges([change]),review=parseUnifiedDiff(raw);if(!review.hasChanges){const diff=change.diff||change.unified_diff||'';return diff?`<pre>${escapeHtml(diff)}</pre>`:''}return `<div class="file-change-inline-diff">${review.files.flatMap(file=>file.hunks.map(hunk=>`<div class="file-change-inline-hunk"><div class="review-hunk-head">${escapeHtml(hunk.header)}</div><div class="review-lines">${hunk.lines.map(reviewLineHtml).join('')}</div></div>`)).join('')}</div>`}
function renderFileChangeOutput(out,item,data){out.dataset.outputKind='file-change';out.className='activity-output file-change-output';const changes=item.changes||[],legacy=activityOutput(item);if(!changes.length){out.innerHTML=`<div class="file-change-progress ${data.active?'loading-shimmer':''}">${escapeHtml(legacy||(data.active?'Waiting for patch details…':'No patch details'))}</div>`;return}out.innerHTML=changes.map(change=>{const path=change.path||change.filePath||'Changed file',kind=typeof change.kind==='string'?change.kind:change.kind?.type||'update';return `<section class="file-change-output-item"><div class="file-change-output-head">${codexIcon('fileDiff')}<span>${escapeHtml(shortPath(path))}</span><small>${escapeHtml(kind)}</small></div>${inlineFileChangeDiff(change)}</section>`}).join('')}
function isExplorationActivity(item,data=summarizeActivity(item)){return item.type==='commandExecution'&&['read','search','list'].includes(data.category)}
function renderActivityOutput(out,item,data){if(item.type==='imageView'){out.dataset.outputKind='image';out.className='activity-output activity-image-output';out.innerHTML=renderItemImages(item,{cwd:imageCwd(item),className:'activity-image-grid'})||'<div class="message-image-unavailable" data-i18n-ui>Image unavailable</div>';return}if(item.type==='commandExecution' && (data.category==='command' || out.previousElementSibling?.hasAttribute('data-lazy-command'))){renderCommandShell(out,item,data);return}if(item.type==='fileChange'){renderFileChangeOutput(out,item,data);return}if(item.type==='reasoning'){const text=activityOutput(item);out.dataset.outputKind='reasoning';out.className='activity-output reasoning-output message-text';out.innerHTML=text?renderAssistantMarkdown(text,{cwd:imageCwd(item)}):'';return}out.dataset.outputKind='plain';out.className='activity-output';out.textContent=isExplorationActivity(item,data)?'':activityOutput(item)||''}
function activityItemExpansionKey(row){const threadId=state.active?.id,turnId=row.closest('[data-turn-id]')?.dataset.turnId,itemId=row.dataset.itemId;return threadId&&turnId&&itemId?`codex-webui-activity-item:${threadId}:${turnId}:${itemId}`:null}
function savedActivityItemExpansion(row){const key=activityItemExpansionKey(row),saved=key&&preferences.getItem(key);return saved==='open'?true:saved==='closed'?false:null}
function setActivityExpanded(row,expanded,persist=false){if(row.hasAttribute('data-command') && (persist || expanded))scheduleWatch();row.classList.toggle('expanded',expanded);row.setAttribute('aria-expanded',String(expanded));if(persist&&expanded)revealScene(row.nextElementSibling);if(persist){const key=activityItemExpansionKey(row);if(key)preferences.setItem(key,expanded?'open':'closed')}}
function motionIcon(name){return `<span class="activity-motion" data-animation="${name}"></span>`}
const motionRequests=new WeakMap();
async function mountMotion(row,name){
  const holder=row.querySelector('.activity-motion');
  if(!holder)return;
  if(reducedMotion.matches){stopMotion(row);return}
  state.motion.get(row)?.destroy();
  state.motion.delete(row);
  const owner={};
  motionRequests.set(row,owner);
  const current=()=>holder.isConnected&&motionRequests.get(row)===owner;
  try{
    const data=await apiFetch(`/assets/codex-motion/${name}.json`).then(response=>response.json());
    if(!current())return;
    if(reducedMotion.matches){stopMotion(row);return}
    holder.replaceChildren();
    const animation=lottie.loadAnimation({container:holder,renderer:'svg',loop:true,autoplay:!row.closest('.waiting-approval'),
      animationData:data,rendererSettings:{preserveAspectRatio:'xMidYMid meet'}});
    state.motion.set(row,animation);
  }catch{if(current())holder.innerHTML=codexIcon('loaderCircle','motion-fallback')}
}
function activityIconName(item,data=summarizeActivity(item)){if(item.type==='reasoning')return null;if(data.tone==='error')return'triangleAlert';if(item.type==='fileChange')return'fileDiff';if(data.category==='image')return'image';if(data.category==='read')return'file';if(data.category==='search'||item.type==='webSearch')return'search';if(data.category==='list')return'list';if(data.category==='command')return'terminal';return'wrench'}
function stopMotion(row,tone){motionRequests.delete(row);const animation=state.motion.get(row);animation?.destroy();state.motion.delete(row);const holder=row.querySelector('.activity-motion'),turnId=row.closest('[data-turn-id]')?.dataset.turnId,item=state.activityItems.get(turnId)?.get(row.dataset.itemId),data=item?summarizeActivity(item):{tone};if(!holder)return;const icon=activityIconName(item||{},data);holder.innerHTML=icon?codexIcon(icon):''}
function activityItemId(item){return String(item.id||item.callId||item.requestId||`${item.type}-${Date.now()}`)}
reducedMotion.addEventListener('change',()=>{
  for(const row of document.querySelectorAll('.activity-item.active')){
    const holder=row.querySelector('.activity-motion');if(!holder)continue;
    if(reducedMotion.matches)stopMotion(row);else if(!row.closest('.waiting-approval'))mountMotion(row,holder.dataset.animation);
  }
  for(const entry of Object.values(terminalStates))if(entry.term)entry.term.options.cursorBlink=!reducedMotion.matches;
});
function activityPreview(item, info) {
  let label = info.label, detail = info.detail;
  if (info.category === 'command' && detail) {
    if (info.tone !== 'error') label = info.active ? 'Running command' : 'Ran';
    // Keep multiline commands inside the expanded row.
    detail = detail.trim().split(/\r?\n/, 1)[0];
  } else if (item.type === 'mcpToolCall' || item.type === 'dynamicToolCall') {
    if (info.tone !== 'error') label = info.active ? 'Calling' : 'Called';
    detail = [item.server, item.tool].filter(Boolean).join('.');
  } else if (info.category === 'side-task') {
    // Do not copy a delegated prompt into the collapsed summary.
    detail = item.agentPath;
  } else if (detail) {
    detail = shortPath(detail);
  }
  return [t(label), detail?.slice(0, 300)].filter(Boolean).join(' ');
}
function commandRowSummary(item,data,expanded){if(data.active)return data.label;const interrupted=item.executionStatus==='interrupted'||item.status==='interrupted'||item.status==='cancelled',command=commandText(item);if(expanded)return interrupted?'Stopped command':'Ran command';return`${interrupted?'Stopped':'Ran'}${command?` ${command}`:' command'}`}
function updateCommandRowSummary(row,item,data,expanded=row.classList.contains('expanded')){const summary=row.querySelector('.activity-name');if(summary)summary.textContent=commandRowSummary(item,data,expanded)}
// Keep each event and its paired output in place for deltas and reordered snapshots.
// Adjacent successful reads share a visible, deduplicated list like the TUI.
function compactReadRows(rows, data) {
  let first, names;
  function flush() {
    if (first) first.textContent = [...names].join(', ');
    first = null;
  }
  rows.forEach((row, i) => {
    const info = data[i];
    row.hidden = false;
    if (info.category !== 'read' || info.active || info.tone === 'error' || row.hasAttribute('data-command')) {
      flush();
      return;
    }
    if (!first) {
      first = row.querySelector('.activity-detail');
      names = new Set();
    } else row.hidden = true;
    names.add(shortPath(info.detail));
  });
  flush();
}
function updateActivitySummary(activity) {
  const turn = activity.closest('[data-turn-id]'), turnId = turn?.dataset.turnId;
  const allItems = state.activityItems.get(turnId), summary = activity.querySelector('.activity-summary-copy');
  if (!turn || !summary) return;
  const rows = [...activity.querySelectorAll('.activity-item')];
  const items = rows.map(row => allItems?.get(row.dataset.itemId));
  if (!items.length || items.some(item => !item)) return;
  const data = items.map(summarizeActivity);
  const active = data.findLastIndex(info => info.active);
  const latest = active < 0 ? items.length - 1 : active;
  const failed = data.filter(info => info.tone === 'error').length;
  const single = items.length === 1;
  const waiting = activity.classList.contains('waiting-approval');
  activity.classList.toggle('single', single);
  activity.classList.toggle('active', active >= 0);
  compactReadRows(rows, data);
  const count = activity.querySelector('.activity-summary-count');
  count.textContent = single ? '' : t('{count} tool calls', {count:items.length});
  activity.querySelector('.activity-summary-failed').textContent =
    failed && !single ? ' · ' + t('{count} failed', {count:failed}) : '';
  summary.classList.toggle('loading-shimmer', active >= 0 && !waiting);
  summary.textContent = waiting ? t('Waiting for approval') : activityPreview(items[latest], data[latest]);
  setActivityGroupOpen(activity, single || savedActivityGroupExpansion(activity) === true);
  syncTurnProgress(turnId);
}
function addActivity(item,activity,id=activityItemId(item),batch){
  const data=summarizeActivity(item), turnId=activity.closest('[data-turn-id]').dataset.turnId;
  const items=state.activityItems.get(turnId)||new Map, box=activity.querySelector('.activity-items');
  let row=items.has(id) && box.querySelector(`[data-item-id="${CSS.escape(id)}"]`);
  const old=items.get(id);
  if(!data.active && item.deferredOutput && old?.type==='commandExecution' && !old.deferredOutput && old.status===item.status &&
      (old.aggregatedOutput || old.output))item=old;
  // Output deltas update the displayed row in place, never the wire base.
  items.set(id,batch && data.active ? {...item} : item);
  state.activityItems.set(turnId,items);
  if(!row){
    row=document.createElement('div');
    row.className='activity-item';
    row.dataset.itemId=id;
    const out=document.createElement('div');
    out.className='activity-output';
    box.append(row,out);
  }
  // Preserve the row/output pair for grouping and ordering. A collapsed
  // history group needs only its summary until it is opened.
  if(batch && !row.dataset.expansionInitialized && !data.active &&
      (item.type==='fileChange'||(item.type==='commandExecution' && data.category==='command')))
    row.classList.add('deferred-activity');
  else paintActivityRow(row,item,data);
  if(batch)batch.groups.add(activity);
  else updateActivitySummary(activity);
  return row;
}
async function loadCommandOutput(row,item){
  if(row.hasAttribute('aria-busy'))return;
  const turnId=row.closest('[data-turn-id]')?.dataset.turnId,threadId=state.active?.id;
  const items=state.activityItems.get(turnId);
  row.setAttribute('aria-busy','true');
  try{
    const reply=await readHistory({op:'output',threadId,turnId,itemId:item.id,cursor:item.deferredOutput?.cursor,
      running:summarizeActivity(item).active});
    if(!row.isConnected || items!==state.activityItems.get(turnId) || items.get(item.id)!==item ||
        state.active?.id!==threadId || !visibleCommands.has(row))return;
    if(reply.item?.id!==item.id)throw new Error();
    items.set(item.id,reply.item);
    paintActivityRow(row,reply.item,summarizeActivity(reply.item));
  }catch{
    if(row.isConnected && items?.get(item.id)===item && visibleCommands.has(row)){
      setActivityExpanded(row,false,true);
      toast(t('Could not load task details. Try again.'));
    }
  }finally{
    row.removeAttribute('aria-busy');
    if(row.isConnected && items?.get(item.id)!==item && visibleCommands.has(row))scheduleWatch();
  }
}
function paintActivityRow(row,item,data){
  const imageView=item.type==='imageView',reasoning=item.type==='reasoning',command=item.type==='commandExecution'&&data.category==='command',fileChange=item.type==='fileChange',wasActive=row.dataset.activityWasActive==='true',savedExpanded=savedActivityItemExpansion(row),existingExpanded=row.dataset.expansionInitialized?row.classList.contains('expanded'):imageView,expanded=reasoning?(data.active?true:wasActive?false:(savedExpanded??existingExpanded)):(savedExpanded??existingExpanded);row.dataset.expansionInitialized='true';row.dataset.activityWasActive=String(data.active);row.className=`activity-item ${command?'command-activity ':''}${reasoning?'reasoning-activity ':''}${imageView?'image-activity ':''}${fileChange?'file-change-activity ':''}${data.active?'active':'settled'} ${data.tone}`;if(command){state.motion.get(row)?.destroy();state.motion.delete(row);row.innerHTML=`<span class="activity-command-icon">${icons.terminal}</span><div class="activity-copy"><div class="activity-name ${data.active?'loading-shimmer':''}">${escapeHtml(commandRowSummary(item,data,expanded))}</div></div><span class="activity-command-chevron">${icons.chevron}</span>`}else if(reasoning){state.motion.get(row)?.destroy();state.motion.delete(row);row.innerHTML=`<div class="activity-copy"><div class="activity-name ${data.active?'loading-shimmer':''}">${escapeHtml(data.label)}</div></div><span class="activity-reasoning-chevron">${icons.chevron}</span>`}else{const detail=shortPath(data.detail||'');row.innerHTML=`${motionIcon(data.animation)}<div class="activity-copy"><div class="activity-name ${data.active?'loading-shimmer':''}"><span class="activity-label">${escapeHtml(data.label)}</span>${detail?` <span class="activity-detail">${escapeHtml(detail)}</span>`:''}</div></div><span class="activity-result">${fileChange?icons.chevron:''}</span>`}const out=row.nextElementSibling;
  if(item.deferredOutput)row.setAttribute('data-lazy-command','');
  row.toggleAttribute('data-command',item.type==='commandExecution' &&
    (command || row.hasAttribute('data-lazy-command')));
  renderActivityOutput(out,item,data);
  if(item.deferredOutput && item.type==='commandExecution'){
    const pre=out.querySelector('pre');
    if(pre)pre.textContent=t('Loading…');
    if(expanded)scheduleWatch();
  }
  const reasoningOutput=reasoning&&!!activityOutput(item),expandable=imageView||row.hasAttribute('data-command')||fileChange||(reasoning&&!data.active&&reasoningOutput)||(!reasoning&&!isExplorationActivity(item,data)&&!!activityOutput(item));if(reasoning&&data.active&&reasoningOutput){row.removeAttribute('role');row.removeAttribute('aria-expanded');row.tabIndex=-1;row.classList.add('expanded')}else if(expandable){row.setAttribute('role','button');row.tabIndex=0;setActivityExpanded(row,expanded)}else{row.removeAttribute('role');row.removeAttribute('aria-expanded');row.tabIndex=-1;row.classList.remove('expanded')}row.onclick=expandable?()=>{const next=!row.classList.contains('expanded');setActivityExpanded(row,next,true);if(command)updateCommandRowSummary(row,item,data,next)}:null;row.onkeydown=expandable?event=>{if(event.key==='Enter'||event.key===' '){event.preventDefault();row.click()}}:null;if(!command&&!reasoning){if(data.active)mountMotion(row,data.animation);else stopMotion(row,data.tone)}
}
function diffForTurn(turnId){return state.turnDiffs.get(turnId)||null}
function recordTurnReview(turnId,raw,source='fileChange'){if(!turnId||!raw)return null;const existing=state.turnDiffs.get(turnId);if(source!=='native'&&existing?.source==='native')return existing;const review=parseUnifiedDiff(raw);if(!review.hasChanges)return null;review.turnId=turnId;review.raw=raw;review.source=source;state.turnDiffs.set(turnId,review);state.activeReview=review;$('#reviewTab').hidden=false;renderChanges();return review}
function syncTurnReviewFromItems(turnId){const items=state.activityItems.get(turnId),changes=items?[...items.values()].flatMap(item=>item?.type==='fileChange'&&Array.isArray(item.changes)?item.changes:[]):[],raw=unifiedDiffFromFileChanges(changes);if(raw)recordTurnReview(turnId,raw)}
function saveReviewPreferences(){preferences.setItem('codex-webui-review-preferences',JSON.stringify(reviewPreferences))}
function reviewLineHtml(line){if(!line)return '<div class="review-line empty"><span class="review-sign"></span><code></code></div>';return `<div class="review-line ${line.type}"><span class="review-sign">${line.type==='add'?'+':line.type==='delete'?'−':' '}</span><code>${escapeHtml(line.text)}</code></div>`}
function reviewHunkHtml(hunk){if(reviewPreferences.mode==='split'){return `<div class="review-split-lines">${splitDiffHunk(hunk).map(row=>`<div class="review-split-row"><div class="review-side old">${reviewLineHtml(row.left)}</div><div class="review-side new">${reviewLineHtml(row.right)}</div></div>`).join('')}</div>`}return `<div class="review-lines">${hunk.lines.map(reviewLineHtml).join('')}</div>`}
function syncReviewControls(review){const has=!!review?.hasChanges;$('#reviewMode').disabled=!has;$('#reviewWrap').disabled=!has;$('#reviewExpand').disabled=!has;$('#reviewPatch').disabled=!has||!state.active?.id||!review?.turnId;$('#reviewMode').title=reviewPreferences.mode==='unified'?'Switch to split diff':'Switch to unified diff';$('#reviewWrap').title=reviewPreferences.wrap?'Disable word wrap':'Enable word wrap';$('#reviewExpand').title=reviewPreferences.expanded?'Collapse all diffs':'Expand all diffs';$('#reviewPatch').title=reviewPatchState==='undo'?'Undo changes':'Reapply changes';$('#reviewPatch').innerHTML=codexIcon(reviewPatchState==='undo'?'undo':'redo')}
function renderChanges(){const list=$('#changeList'),review=state.activeReview||[...state.turnDiffs.values()].at(-1)||null,reviewVisible=document.body.classList.contains('side-panel-open')&&!$('#reviewPanelContent').hidden;document.body.classList.toggle('review-split-open',reviewVisible&&reviewPreferences.mode==='split'&&!!review?.hasChanges&&innerWidth>1200);list.dataset.mode=reviewPreferences.mode;list.classList.toggle('wrap',reviewPreferences.wrap);if(review?.hasChanges){$('#changeCount').textContent=review.fileCount;$('#changeSummary').textContent=`${review.fileCount} changed file${review.fileCount===1?'':'s'}`;$('#reviewStats').innerHTML=`<span class="plus">+${review.linesAdded}</span><span class="minus">−${review.linesDeleted}</span>`;list.innerHTML='';for(const file of review.files){const section=document.createElement('section');section.className='review-file';section.dataset.path=file.path;section.innerHTML=`<button class="review-file-head" aria-expanded="${reviewPreferences.expanded}">${codexIcon('chevronDown','review-chevron')}<span class="review-file-name">${escapeHtml(shortPath(file.path))}</span><span class="review-file-stats"><span class="plus">+${file.linesAdded}</span><span class="minus">−${file.linesDeleted}</span></span></button><div class="review-hunks"${reviewPreferences.expanded?'':' hidden'}></div>`;const body=section.querySelector('.review-hunks');if(reviewVisible)for(const hunk of file.hunks){const h=document.createElement('div');h.className='review-hunk';h.innerHTML=`<div class="review-hunk-head">${escapeHtml(hunk.header)}</div>${reviewHunkHtml(hunk)}`;body.append(h)}section.querySelector('.review-file-head').onclick=e=>{const open=e.currentTarget.getAttribute('aria-expanded')==='true';e.currentTarget.setAttribute('aria-expanded',String(!open));body.hidden=open};list.append(section)}syncReviewControls(review);return}$('#reviewStats').textContent='';$('#changeCount').textContent=state.changes.size;$('#changeSummary').textContent=state.changes.size?`${state.changes.size} changed file${state.changes.size===1?'':'s'}`:'No changes yet';list.innerHTML='';for(const [path,ch] of state.changes){const el=document.createElement('div');el.className='change-item';el.innerHTML=`<div class="change-path">${icons.file}<span>${escapeHtml(shortPath(path))}</span></div><div class="change-stats"><span class="plus">+${ch.additions||0}</span> <span class="minus">−${ch.deletions||0}</span></div>`;list.append(el)}if(!state.changes.size)list.innerHTML='<div class="panel-empty">Changes made by Codex will appear here.</div>';syncReviewControls(null)}
async function applyActiveReviewPatch(){const review=state.activeReview;if(!review?.turnId||!state.active?.id)return;const action=reviewPatchState,button=$('#reviewPatch');button.disabled=true;button.innerHTML=codexIcon('loaderCircle','review-loading');try{const response=await apiFetch('/api/review/patch',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({threadId:state.active.id,turnId:review.turnId,action})}),result=await response.json();if(!response.ok)throw new Error(result.error||'Review patch failed');reviewPatchState=action==='undo'?'reapply':'undo';toast(action==='undo'?'Changes reverted':'Changes reapplied')}catch(error){toast(error.message)}finally{syncReviewControls(review)}}
function applyTerminalInteraction(p){const itemId=String(p.itemId),current=state.activityItems.get(p.turnId)?.get(itemId);if(current?.type!=='commandExecution')return;let buffer=current.terminalInputBuffer||'',commands=[];for(const char of String(p.stdin||'')){if(char==='\r'||char==='\n'){const command=buffer.trim();if(command)commands.push(command);buffer='';continue}if(char==='\u0003'){buffer='';continue}if(char==='\b'||char==='\u007f'){buffer=buffer.slice(0,-1);continue}buffer+=char}const actions=[...(current.commandActions||[]),...commands.map(command=>({type:'unknown',command}))];upsertItem({...current,status:'inProgress',terminalInputBuffer:buffer,commandActions:actions},p.turnId)}

function onNotification(method,p){
  if(method.startsWith('thread/realtime/'))return voice.event(method,p);
  if(method==='webui/threadActivity'){
    previews.save(p.threadId,null);
    if(document.hidden)return;
    if(p.threadId===state.active?.id){scheduleActiveThreadSync(0);return}
    const index=state.threads.findIndex(thread=>thread.id===p.threadId);
    if(index<0){refreshThreadsSoon();return}
    const recencyAt=Math.floor(Date.now()/1000);
    const [thread]=state.threads.splice(index,1);
    state.threads.unshift({...thread,recencyAt});
    threadListSignature='';
    recentChats?.activity(p.threadId,{recencyAt});
    renderThreads();
    return;
  }
  if(method==='thread/reverted'){
    previews.save(p.threadId,null);
    return historyActions.reverted(p.threadId);
  }
  if(method==='account/rateLimits/updated'){
    updateAccountUsage(p.rateLimits);
    return;
  }
  if(method==='turn/completed')scheduleAccountUsageRefresh();
  if(method==='thread/queue/changed'){
    if(p.threadId===state.active?.id)queue.refresh();
    return;
  }
  if(method==='serverRequest/resolved'){
    const req=pendingRequests.get(p.requestId);
    if(!req||!p.threadId||req.params.threadId===p.threadId)removeRequest(p.requestId);
    return;
  }
  if(method==='turn/completed'||method==='thread/closed'){
    for(const [id,req] of pendingRequests){
      if(req.params.threadId===p.threadId&&(method==='thread/closed'||!p.turn?.id||req.params.turnId===p.turn.id))removeRequest(id);
    }
  }
  if(method==='thread/status/changed'||method==='turn/started'||method==='turn/completed')updateSidebarThreadActivity(method,p);
  if (p.threadId && p.threadId !== state.active?.id) {
    if (method === 'turn/completed') {
      maybeNotifyTaskCompleted(p);
      refreshThreadsSoon();
      return;
    }
    if (method.startsWith('item/') || method.startsWith('turn/') || method === 'serverRequest/resolved') return;
  }
  if (p.threadId && p.turnId && method.startsWith('item/') && typeof p.delta === 'string')
    latestStream = {threadId:p.threadId,turnId:p.turnId,at:performance.now()};
  resumeFollowingBeforeUpdate();
  if(method==='account/updated'){schedules.reset();loadAccount(true)}
  else if(method==='thread/compacted'&&(!p.threadId||p.threadId===state.active?.id)){
    const turn=state.turns.get(p.turnId);
    const row=turn?.querySelector('.context-compaction[data-active]');
    if(row)finishCompaction(row,true);
    else if(!turn?.querySelector('.context-compaction'))toast(t('Context compacted'));
    refreshWorkingIndicator(turn);
  }
  else if(method==='thread/started'){addStartedThread(p.thread);renderThreads()}
  else if(method==='thread/name/updated')updateChatName(p.threadId,p.threadName??p.name??'');
  else if(method==='turn/started'){
    setActiveTurnId(p.turn?.id||'');
    const turn=state.turns.get(p.turn?.id);
    if(turn){
      syncTurnProgress(p.turn.id,{...p.turn,status:'inProgress'});
      turn.dataset.startedAtMs??=String(Date.now());
      refreshWorkingIndicator(turn);
    }
    scrollBottom();
    scheduleActiveThreadSync(0);
  }
  else if(method==='turn/plan/updated'){
    const turn=state.turns.get(p.turnId);
    if(turn){
      turn.dataset.planStep=p.plan?.find(step=>step.status==='inProgress')?.step||'';
      refreshWorkingIndicator(turn);
    }
  }
  else if(method==='item/started')upsertItem({...p.item,status:'inProgress'},p.turnId);
  else if(method==='item/completed'){const status=['failed','declined','interrupted','cancelled','canceled'].includes(p.item?.status)?p.item.status:'completed';upsertItem({...p.item,status},p.turnId)}
  else if(method==='item/agentMessage/delta'){let el=state.items.get(p.itemId);if(!el){upsertItem({id:p.itemId,type:'agentMessage',text:''},p.turnId);el=state.items.get(p.itemId)}const body=el.querySelector('.message-text');body.dataset.raw=(body.dataset.raw||'')+p.delta;paintAssistant(body,body.dataset.raw,p.turnId,imageCwd());scrollBottom()}
  else if(method==='item/reasoning/summaryPartAdded')upsertReasoningDelta(p,null);
  else if(method==='item/reasoning/summaryTextDelta')upsertReasoningDelta(p,'summary');
  else if(method==='item/reasoning/textDelta')upsertReasoningDelta(p,'content');
  else if(method==='item/commandExecution/outputDelta'){const turn=state.turns.get(p.turnId),row=turn?.querySelector(`[data-item-id="${CSS.escape(p.itemId)}"]`),item=state.activityItems.get(p.turnId)?.get(String(p.itemId));if(item)item.aggregatedOutput=(item.aggregatedOutput||'')+(p.delta||'');if(row){const target=row.nextElementSibling.querySelector('.command-shell-output pre')||row.nextElementSibling;target.textContent=(target.classList.contains('empty')?'':target.textContent||'')+(p.delta||'');target.classList.remove('empty')}}
  else if(method==='item/commandExecution/terminalInteraction')applyTerminalInteraction(p)
  else if(method==='item/fileChange/outputDelta'){const itemId=String(p.itemId),current=state.activityItems.get(p.turnId)?.get(itemId),item=current?.type==='fileChange'?{...current,status:'inProgress'}:{id:itemId,type:'fileChange',status:'inProgress',changes:[]};item.aggregatedOutput=(item.aggregatedOutput||'')+(p.delta||'');upsertItem(item,p.turnId)}
  else if(method==='item/fileChange/patchUpdated'){const itemId=String(p.itemId),current=state.activityItems.get(p.turnId)?.get(itemId),item=current?.type==='fileChange'?{...current,status:'inProgress',changes:p.changes||[]}:{id:itemId,type:'fileChange',status:'inProgress',changes:p.changes||[]};upsertItem(item,p.turnId)}
  else if(method==='turn/diff/updated'){if(p.threadId&&state.active?.id&&p.threadId!==state.active.id)return;recordTurnReview(p.turnId,p.diff||'','native')}
  else if(method==='turn/completed'){
    if((!p.threadId||p.threadId===state.active?.id)&&(!p.turn?.id||activeTurnId()===p.turn.id))setActiveTurnId('');
    if(p.turn?.id){
      const completed={...p.turn,status:p.turn.status??'completed'};
      if(completed.items?.length)renderTurn(completed);
      else syncTurnProgress(p.turn.id,completed);
    }
    maybeNotifyTaskCompleted(p);
    scheduleActiveThreadSync(0);
    refreshThreadsSoon();
  }
  else if(method==='thread/tokenUsage/updated'){const threadId=p.threadId||state.active?.id;if(threadId&&p.tokenUsage)state.tokenUsage.set(threadId,p.tokenUsage);if(threadId===state.active?.id)renderContextUsage()}
  else if(method==='thread/status/changed'){
    if(p.threadId===state.active?.id){
      const wasUnloaded=state.active.status?.type==='notLoaded';
      state.active.status=p.status;
      historyActions.sync();
      if(wasUnloaded)void subscribeToLoadedThread(state.active);
      scheduleActiveThreadSync(0);
    }
    refreshThreadsSoon();
  }
  else if(method==='error')toast(p.error?.message||p.message||'Codex error');
}
function upsertReasoningDelta(p,field){const itemId=String(p.itemId),items=state.activityItems.get(p.turnId),current=items?.get(itemId),item=current?.type==='reasoning'?{...current,status:'inProgress'}:{id:itemId,type:'reasoning',status:'inProgress',summary:[],content:[]};if(field){const index=field==='summary'?(p.summaryIndex??0):(p.contentIndex??0),parts=Array.isArray(item[field])?[...item[field]]:[];while(parts.length<=index)parts.push('');parts[index]=(parts[index]||'')+(p.delta||'');item[field]=parts}upsertItem(item,p.turnId);scrollBottom()}
function setApprovalWaiting(group,itemId,waiting){if(!group)return;const row=itemId?group.querySelector(`[data-item-id="${CSS.escape(itemId)}"]`):null,summary=group.querySelector('.activity-summary-copy');group.classList.toggle('waiting-approval',waiting);if(waiting){summary.textContent=t('Waiting for approval');summary.classList.remove('loading-shimmer');if(row){row.querySelector('.activity-name')?.classList.remove('loading-shimmer');state.motion.get(row)?.pause()}}else{if(row){row.querySelector('.activity-name')?.classList.add('loading-shimmer');const clip=state.motion.get(row),holder=row.querySelector('.activity-motion');if(clip)clip.play();else if(holder&&!reducedMotion.matches)mountMotion(row,holder.dataset.animation)}updateActivitySummary(group)}}
function approvalIcon(kind){return kind==='network'?codexIcon('globe'):kind==='patch'?codexIcon('fileDiff'):kind==='permission'?codexIcon('shield'):codexIcon('terminal')}
function approvalBody(model,p){if(model.kind==='exec'||model.kind==='network')return `<div class="approval-command"><code>${escapeHtml(p.command||model.title)}</code></div>`;if(model.kind==='patch'){const review=diffForTurn(p.turnId);return review?.hasChanges?`<button type="button" class="approval-review-link">${codexIcon('fileDiff')}<span>Review ${review.fileCount} changed file${review.fileCount===1?'':'s'}</span><span class="plus">+${review.linesAdded}</span><span class="minus">−${review.linesDeleted}</span></button>`:''}return permissionRows(p.permissions).map(row=>`<div class="permission-row"><span>${escapeHtml(row.label)}</span><code>${escapeHtml(shortPath(row.value))}</code></div>`).join('')}
const pendingRequests=new Map();
function removeRequest(id){
  pendingRequests.delete(id);
  const entry=state.requestCards.get(id);
  if(!entry)return;
  const turn=entry.card.closest('[data-turn-id]');
  entry.card.remove();
  refreshWorkingIndicator(turn);
  state.requestCards.delete(id);
  if(entry.group&&!Array.from(state.requestCards.values()).some(other=>other.group===entry.group)){
    setApprovalWaiting(entry.group,entry.itemId,false);
  }
}
function restoreRequests(requests){
  const snapshot=new Map(requests.map(req=>[req.id,req]));
  for(const [id,req] of pendingRequests){
    if(!snapshot.has(id)||snapshot.get(id).requestKey!==req.requestKey)removeRequest(id);
  }
  for(const req of requests)pendingRequests.set(req.id,req);
  renderPendingRequests();
}
function renderPendingRequests(){
  for(const req of pendingRequests.values())onServerRequest(req);
}
async function sendAnswer(req,result,card){
  if(pendingRequests.get(req.id)?.requestKey!==req.requestKey||!card.isConnected)return;
  try{
    await respondToCodex(req.id,result,undefined,req.requestKey);
    if(pendingRequests.get(req.id)?.requestKey===req.requestKey)removeRequest(req.id);
  }catch(error){
    if(!error?.silentTransportSwitch)toast(t(error.message));
    if(error.message==='Request expired or already answered'&&state.requestCards.get(req.id)?.card===card)removeRequest(req.id);
    card.querySelectorAll('button').forEach(button=>button.disabled=false);
  }
}
function mobileState(kind,threadId=state.active?.id){
  window.webkit?.messageHandlers?.mobile?.postMessage({kind,threadId:pushThread(threadId)||null});
}
window.codexMobileOpen=async({threadId,turnId,requestKey,voice})=>{
  if(typeof threadId!=='string'||!threadId)return false;
  const route=pushRoute(threadId);
  if(!route)return false;
  if(runtime && runtime!==route.target){await switchRuntime(route.target,voice ? route.id : undefined);return false}
  threadId=route.id;
  if(!state.connected||!threadId)return false;
  setMobileSidebarOpen(false);
  if($('#settingsDialog').open)closeSettings();
  for(const dialog of document.querySelectorAll('dialog[open]'))dialog.close();
  if(!$('#sidePanel').hidden)setSidePanelOpen(false,false);
  if(!$('#summaryPanel').hidden)setSummaryPanelOpen(false);
  if(!$('#bottomPanel').hidden)setBottomPanelOpen(false);
  // A provisional sidebar selection is not a loaded conversation. A push
  // must supersede an in-flight restore, even when both target the same ID.
  if(threadIsOpen(threadId))await syncActiveThread();
  else if(!await openThread(threadId,null,'notification'))return false;
  if(!state.connected||!threadIsOpen(threadId))return false;
  renderPendingRequests();
  await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
  if(!state.connected||!threadIsOpen(threadId))return false;
  mobileState('active',threadId);
  const req=requestKey&&[...pendingRequests.values()].find(r=>r.requestKey===requestKey&&r.params.threadId===threadId);
  const card=req?state.requestCards.get(req.id)?.card:requestKey?.startsWith('async:')?
    state.items.get(requestKey.slice(6))?.querySelector('.question-card:not([hidden])'):null;
  if(requestKey&&!card)toast(t('Request expired or already answered'));
  const target=card||state.turns.get(turnId);
  if (target?.isConnected) {
    stopOpeningFollow();
    target.scrollIntoView({block:card?'center':'end'});
  } else $('#conversation').scrollTop=$('#conversation').scrollHeight;
  return true;
};
function onServerRequest(req){
  const p=req.params||{};
  if(req.requestKey)pendingRequests.set(req.id,req);
  if(p.threadId && p.threadId!==state.active?.id)return;
  if(state.requestCards.get(req.id)?.card.isConnected)return;
  if(req.method==='item/tool/requestUserInput'&&p.questions?.length){
    resumeFollowingBeforeUpdate();
    const card=questionForm(p.questions,t,result=>sendAnswer(req,result,card));
    const turn=ensureTurnTimeline(p.turnId||'question',$('#conversation'));
    turn.querySelector('.turn-event-stream').append(card);
    state.requestCards.set(req.id,{card});
    refreshWorkingIndicator(turn);
    scrollBottom();
    return;
  }
  // Other app-server clients can handle request types this UI cannot display.
  if(!['item/commandExecution/requestApproval','item/fileChange/requestApproval','item/permissions/requestApproval'].includes(req.method))return;
  resumeFollowingBeforeUpdate();
  const group=ensureActivity(p.turnId||'approval',$('#conversation'),p.itemId),model=buildApprovalModel(req),card=document.createElement('section');card.className='approval-card';card.dataset.codexApprovalSurface='';card.innerHTML=`<div class="approval-content"><div class="approval-identity">${approvalIcon(model.kind)}<span>${escapeHtml(model.identity)}</span></div><div class="approval-title">${escapeHtml(model.title)}</div>${model.subtitle?`<div class="approval-subtitle">${escapeHtml(shortPath(model.subtitle))}</div>`:''}${model.reason?`<div class="approval-reason"><span>Reason</span><p>${escapeHtml(model.reason)}</p></div>`:''}</div><div class="approval-body">${approvalBody(model,p)}</div><form class="approval-actions">${model.leading?`<button type="button" class="approval-leading">${escapeHtml(model.leading.label)}</button>`:''}<div class="approval-actions-main"><button type="button" class="approval-deny">${escapeHtml(model.deny.label)}</button>${model.scoped?`<div class="approval-split"><button type="submit" class="approval-primary">${escapeHtml(model.primary.label)}</button><button type="button" class="approval-menu-toggle" aria-label="Approval options" aria-expanded="false">${codexIcon('chevronDown')}</button><div class="approval-menu" hidden><button type="button" class="approval-scoped">${escapeHtml(model.scoped.label)}</button></div></div>`:`<button type="submit" class="approval-primary">${escapeHtml(model.primary.label)}</button>`}</div></form>`;group.after(card);state.requestCards.set(req.id,{card,group,itemId:p.itemId});setApprovalWaiting(group,p.itemId,true);refreshWorkingIndicator(group.closest('[data-turn-id]'));const answer=(decision)=>{
    card.querySelectorAll('button').forEach(button=>button.disabled=true);
    void sendAnswer(req,model.kind==='permission'?decision:{decision},card);
  };card.querySelector('form').onsubmit=e=>{e.preventDefault();answer(model.primary.decision)};card.querySelector('.approval-deny').onclick=()=>answer(model.deny.decision);card.querySelector('.approval-scoped')?.addEventListener('click',()=>answer(model.scoped.decision));card.querySelector('.approval-leading')?.addEventListener('click',()=>answer(model.leading.decision));card.querySelector('.approval-review-link')?.addEventListener('click',()=>openReviewPanel(diffForTurn(p.turnId)));const menuToggle=card.querySelector('.approval-menu-toggle'),menu=card.querySelector('.approval-menu');menuToggle?.addEventListener('click',()=>{const open=menu.hidden;menu.hidden=!open;menuToggle.setAttribute('aria-expanded',String(open))});scrollBottom()}
function closeComposerAutocomplete(){const menu=$('#composerAutocomplete');autocompleteState.requestId++;menu.hidden=true;menu.replaceChildren();delete menu.dataset.type;autocompleteState.match=null;autocompleteState.items=[];autocompleteState.selected=0;autocompleteState.message=''}
function fitCommandMenu() {
  const menu=$('#composerAutocomplete');
  if(menu.hidden || menu.dataset.type!=='slash')return;
  const space=$('#composer').getBoundingClientRect().top-$('.topbar').getBoundingClientRect().bottom-12;
  menu.style.setProperty('--command-space',Math.max(64,space)+'px');
}
new ResizeObserver(fitCommandMenu).observe($('#composer'));
window.addEventListener('resize',fitCommandMenu);

function renderComposerAutocomplete() {
  const menu=$('#composerAutocomplete'),items=autocompleteState.items;
  const slash=autocompleteState.match?.type==='slash';
  menu.replaceChildren();
  menu.dataset.type=autocompleteState.match?.type||'';
  menu.setAttribute('aria-label',slash?'Slash command menu':'Mention menu');
  if(!items.length){
    const empty=document.createElement('div');
    empty.className='autocomplete-empty';
    empty.textContent=autocompleteState.message||t(slash?'No commands':'Type to search for files');
    menu.append(empty);
  }
  for(const [index,item] of items.entries()){
    const button=document.createElement('button');
    button.type='button';
    button.className='autocomplete-item'+(index===autocompleteState.selected?' selected':'');
    button.dataset.autocompleteId=item.id;
    button.role='option';
    button.setAttribute('aria-selected',String(index===autocompleteState.selected));
    const command=slash?`<code class="autocomplete-command">/${escapeHtml(item.id)}</code>`:'';
    button.innerHTML=`${codexIcon(item.icon||'file')}<span class="autocomplete-copy"><strong class="autocomplete-title">${command}${escapeHtml(slash?t(item.title):item.title)}</strong><small class="autocomplete-description">${escapeHtml(slash?t(item.description):item.description)}</small></span>`;
    // Cancelling touch pointerdown also cancels WebKit's synthesized click.
    button.onmousedown=event=>event.preventDefault();
    button.onclick=event=>{
      // Do not let the outside-click handler close a menu we just opened.
      event.stopPropagation();
      selectComposerAutocomplete(index);
    };
    menu.append(button);
  }
  menu.hidden=false;
  fitCommandMenu();
  const selected=menu.querySelector('.selected');
  if(!autocompleteState.selected)menu.scrollTop=0;
  else if(selected)selected.scrollIntoView({block:'nearest'});
}
function currentComposerCwd(){if(state.projectless&&!state.active)return'';const path=state.active?.cwd||$('#projectPath').textContent||state.config.defaultCwd;return path.startsWith('~')?state.config.home+path.slice(1):path}
async function searchMentionSuggestions(match){const query=match.query.trim(),requestId=++autocompleteState.requestId;if(!query){autocompleteState.items=[];autocompleteState.message=state.projectless&&!state.active?'Choose a project to mention files':'Type to search for files';renderComposerAutocomplete();return}const tasks=state.threads.filter(thread=>titleOf(thread).toLowerCase().includes(query.toLowerCase())).slice(0,5).map(thread=>({id:`task:${thread.id}`,source:'task',threadId:thread.id,title:titleOf(thread),description:`Task · ${shortPath(thread.cwd)}`,icon:'messageSquare'})),cwd=currentComposerCwd();if(!cwd){autocompleteState.items=[{id:'choose-project',source:'action',title:'Choose project',description:'Select a project to mention files',icon:'folderOpen'},...tasks];autocompleteState.selected=0;autocompleteState.message='';renderComposerAutocomplete();return}autocompleteState.items=[];autocompleteState.message='Searching files…';renderComposerAutocomplete();try{const response=await apiFetch(`/api/files/search?cwd=${encodeURIComponent(cwd)}&query=${encodeURIComponent(query)}`,{cache:'no-store'}),data=await response.json();if(!response.ok)throw new Error(data.error||'File search unavailable');if(requestId!==autocompleteState.requestId||autocompleteState.match?.type!=='mention'||autocompleteState.match.query!==match.query)return;const files=(data.items||[]).map(item=>{const parts=item.path.split('/');return{id:`${item.kind}:${item.path}`,source:item.kind,path:item.path,title:parts.at(-1),description:parts.length>1?parts.slice(0,-1).join('/'):(item.kind==='folder'?'Folder':'File'),icon:item.kind==='folder'?'folderOpen':'file'}});autocompleteState.items=[...files,...tasks];autocompleteState.selected=0;autocompleteState.message=autocompleteState.items.length?'':'No files or tasks found';renderComposerAutocomplete()}catch(error){if(requestId!==autocompleteState.requestId)return;autocompleteState.items=tasks;autocompleteState.message=tasks.length?'':error.message;renderComposerAutocomplete()}}
function updateComposerAutocomplete(){
  if(historyActions.editing)return closeComposerAutocomplete();
  const input=$('#prompt'), match=getComposerAutocomplete(input.value,input.selectionStart??input.value.length);
  if(!match || (match.type==='slash' && input.value.slice(match.end).trim())){closeComposerAutocomplete();return}
  autocompleteState.match=match;
  autocompleteState.selected=0;
  if(match.type==='mention'){searchMentionSuggestions(match);return}
  autocompleteState.requestId++;
  autocompleteState.items=commandSuggestions(match.query,state.active);
  autocompleteState.message='';
  renderComposerAutocomplete();
}
function moveComposerAutocomplete(delta){if(!autocompleteState.items.length)return;autocompleteState.selected=(autocompleteState.selected+delta+autocompleteState.items.length)%autocompleteState.items.length;renderComposerAutocomplete()}
function setPlanMode(active){state.planMode=Boolean(active);refreshComposerPlaceholder();syncPermissionControl()}
function applyAutocompleteToken(match,replacement){const input=$('#prompt'),result=applyComposerSuggestion(input.value,match,replacement);input.value=result.text;input.setSelectionRange(result.cursor,result.cursor);resizePrompt()}
function renderContextTray(){const tray=$('#composerContextTray');tray.innerHTML='';for(const mention of state.composerMentions){const chip=document.createElement('div');chip.className='composer-context-chip';chip.dataset.contextId=mention.id;chip.innerHTML=`${codexIcon(mention.icon||'file')}<span>${escapeHtml(mention.title)}</span><button type="button" aria-label="Remove ${escapeHtml(mention.title)}">${codexIcon('x')}</button>`;chip.querySelector('button').onclick=()=>{state.composerMentions=state.composerMentions.filter(item=>item.id!==mention.id);renderContextTray()};tray.append(chip)}tray.hidden=!state.composerMentions.length}
function commandDialog(title, text, name) {
  const dialog=$('#commandDialog'), field=$('#commandName'), editing=name!==undefined;
  if(dialog.open)return Promise.resolve('');
  $('#commandTitle').textContent=t(title);
  const output=$('#commandOutput');
  output.replaceChildren(text);
  $('#commandOutput').hidden=editing;
  field.hidden=!editing;
  field.value=name??'';
  $('#commandSave').hidden=!editing;
  $('#commandClose').onclick=()=>dialog.close('cancel');
  dialog.returnValue='';
  dialog.showModal();
  if(editing){field.focus();field.select()}
  return new Promise(resolve=>dialog.addEventListener('close',()=>{
    resolve(dialog.returnValue==='save'?field.value.trim():'');
  },{once:true}));
}
async function showSubagents(thread,current) {
  const threads=await loadAgentThreads(thread,rpc,current);
  if(!current())return;
  if(threads.length<2){commandDialog('Subagents',t('No subagents in this chat'));return}
  const list=document.createDocumentFragment();
  const statuses={active:'Running',idle:'Idle',notLoaded:'Not loaded',systemError:'Error'};
  for(const [index,target] of threads.entries()){
    const selected=target.id===thread.id;
    const label=index===0?t('Main chat'):titleOf(target);
    const status=statuses[target.status?.type];
    const detail=[index===0?titleOf(target):target.agentNickname,target.agentRole,status&&t(status)]
      .filter(value=>value && value!==label).join(' · ');
    const button=document.createElement('button');
    button.type='button';
    button.className='autocomplete-item'+(selected?' selected':'');
    button.dataset.threadId=target.id;
    if(selected)button.setAttribute('aria-current','true');
    button.innerHTML=`<span class="autocomplete-copy"><strong class="autocomplete-title">${selected?'✓ ':''}${escapeHtml(label)}</strong><small class="autocomplete-description">${escapeHtml(detail)}</small></span>`;
    button.onclick=()=>{
      $('#commandDialog').close();
      if(!selected && current())void openThread(target.id,target);
    };
    list.append(button);
  }
  commandDialog('Subagents',list);
}
function updateChatName(threadId,name) {
  const entry=state.threads.find(thread=>thread.id===threadId);
  if(entry)entry.name=name;
  if(state.active?.id===threadId){state.active.name=name;renderHeader()}
  renderThreads();
}
const planOverrides=new Map();
async function runComposerCommand(item) {
  const input=$('#prompt'), thread=state.active, threadId=thread?.id, generation=activeThreadSyncGeneration;
  const current=()=>generation===activeThreadSyncGeneration && threadId===state.active?.id;
  const id=item.id;
  closeComposerAutocomplete();
  closeModelMenu();
  closePermissionMenu();
  if(item.requiresThread && !threadId){toast(t('Open a chat first'));return}
  if((id==='compact'||id==='plan') && (activeTurnId() || thread?.status?.type==='active')){
    toast(t('Wait for the current turn to finish'));return;
  }
  // Clear the command from the original draft before any navigation. The
  // destination may have its own saved text and images.
  input.value='';
  drafts.save();
  resizePrompt();
  if(id==='new'){startNewTask();return}
  if(id==='fast'){toggleFast();input.focus();return}
  if(id==='mention' || id==='init'){
    input.value=id==='mention'?'@':t('Inspect this project and create or update AGENTS.md with instructions for Codex.');
    input.focus();
    input.setSelectionRange(input.value.length,input.value.length);
    handlePromptInput();
    return;
  }
  if(id==='plan'){
    setPlanMode(!state.planMode);
    if(threadId)planOverrides.set(threadId,state.planMode);
    toast(t(state.planMode?'Plan mode on':'Plan mode off'));
    input.focus();
    return;
  }
  input.blur();
  try {
    switch(id) {
      case 'resume': setSidebarSearchOpen(true); break;
      case 'subagents': await showSubagents(thread,current); break;
      case 'model': case 'reasoning': openModelMenu(); break;
      case 'permissions': openPermissionMenu(); break;
      case 'project': openFolderPicker(); break;
      case 'config': openSettings(); break;
      case 'diff': openReviewPanel(); break;
      case 'pwd': commandDialog(item.title,currentComposerCwd() || t('No project')); break;
      case 'status': {
        const output=document.createDocumentFragment();
        const limits=document.createElement('span');
        limits.id='statusLimits';
        output.append([
          threadId, currentComposerCwd(), modelDisplay(selectedModel())+' · '+$('#effortLabel').textContent,
          t(selectedPermission().label), state.planMode?t('Plan mode'):null,
          supportsFast(selectedModel())?t(state.fast?'Fast on':'Fast off'):null,
          $('#contextUsage').dataset.tooltip,
        ].filter(Boolean).join('\n'),limits);
        commandDialog(item.title,output);
        renderAccountUsage();
        void loadAccountUsage();
        break;
      }
      case 'copy': {
        const last=[...document.querySelectorAll('#conversation .message-text[data-raw]')].reverse().find(node=>node.dataset.raw.trim());
        if(!last){toast(t('No reply to copy'));break}
        const turnId=last.closest('[data-turn-id]')?.dataset.turnId;
        const text=copyAssistantText(last.dataset.raw,state.activityItems.get(turnId),t);
        try{await navigator.clipboard.writeText(text);toast(t('Copied'))}
        catch{commandDialog(item.title,text)}
        break;
      }
      case 'rename': {
        const name=await commandDialog(item.title,'',thread.name || '');
        if(!name || !current())return;
        await rpc('thread/name/set',{threadId,name});
        updateChatName(threadId,name);
        break;
      }
      case 'fork': {
        const inherited=modelChoice();
        const result=await rpc('host/thread/fork',{threadId});
        modelPrefs.save(result.thread.id,inherited,true);
        addStartedThread(result.thread);
        renderThreads();
        if(current())await openThread(result.thread.id);
        break;
      }
      case 'compact':
        if(thread.canAcceptDirectInput!==true && !await resumeActiveThread())return;
        if(!current())return;
        await rpc('thread/compact/start',{threadId});
        if(current())toast(t('Compaction started'));
        break;
      case 'ps': {
        if(thread.canAcceptDirectInput!==true && !await resumeActiveThread())return;
        if(!current())return;
        const lines=[];
        let cursor=null;
        do {
          const page=await rpc('thread/backgroundTerminals/list',{threadId,cursor,limit:100});
          if(!current())return;
          for(const process of page.data)lines.push(process.processId+' · '+process.command);
          if(cursor && cursor===page.nextCursor)break;
          cursor=page.nextCursor;
        } while(cursor);
        commandDialog(item.title,lines.join('\n\n') || t('No background terminals'));
        break;
      }
      case 'skills': {
        const {skills}=await rpc('host/skills',{cwd:currentComposerCwd()});
        if(!current())return;
        const list=document.createDocumentFragment();
        for(const skill of skills){
          const button=document.createElement('button');
          button.type='button';
          button.className='autocomplete-item';
          button.textContent='$'+skill.name+' · '+skill.description;
          button.onclick=()=>{
            $('#commandDialog').close();
            if(!current())return;
            input.value='$'+skill.name+' '+input.value;
            input.focus();
            handlePromptInput();
          };
          list.append(button);
        }
        commandDialog(item.title,skills.length?list:t('No skills available'));
        break;
      }
      case 'mcp': {
        const {servers}=await rpc('host/mcp/status',{});
        if(current())commandDialog(item.title,servers.map(s=>[s.name+' · '+s.status,...s.tools].join('\n')).join('\n\n') || t('No MCP servers'));
        break;
      }
    }
  } catch(error) {
    if(current())toast(error.message,5000);
  }
}

function selectComposerAutocomplete(index=autocompleteState.selected) {
  const item=autocompleteState.items[index],match=autocompleteState.match;
  if(!item||!match)return;
  if(match.type==='slash'){void runComposerCommand(item);return}
  if(item.source==='action' && item.id==='choose-project'){
    closeComposerAutocomplete();
    openFolderPicker();
    return;
  }
  applyAutocompleteToken(match,'@'+(item.source==='task'?item.title:item.path));
  if(!state.composerMentions.some(mention=>mention.id===item.id))state.composerMentions.push({...item});
  renderContextTray();
  closeComposerAutocomplete();
  drafts.save();
  $('#prompt').focus();
}
function handlePromptInput(){drafts.save();resizePrompt();updateComposerAutocomplete()}
function handlePromptKeydown(event) {
  // Some browsers report an IME key as 229 at the composition boundary.
  if (event.isComposing || event.keyCode === 229) return;
  if (!$('#composerAutocomplete').hidden) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveComposerAutocomplete(event.key === 'ArrowDown' ? 1 : -1);
      return;
    }
    if (autocompleteState.items.length && ((event.key === 'Enter' && !event.shiftKey) || event.key === 'Tab')) {
      event.preventDefault();
      selectComposerAutocomplete();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      closeComposerAutocomplete();
      return;
    }
  }
  if (event.key === 'Enter' && !event.shiftKey) {
    if (event.ctrlKey) return void submitPrompt(event, {steer:true});
    event.preventDefault();
    $('#composer').requestSubmit();
  }
}
async function resumeActiveThread() {
  if (!state.active) return null;
  const threadId = state.active.id, generation = activeThreadSyncGeneration;
  const resumed = await rpc('thread/resume', {threadId, excludeTurns: true});
  if (generation !== activeThreadSyncGeneration || threadId !== state.active?.id) return null;
  state.active = {...state.active, ...resumed.thread, turns: state.active.turns};
  renderHeader();
  return resumed;
}
const attachmentButton = document.querySelector('[data-composer-control="add"]');
const attachmentInput = $('#composerFileInput');
let attachmentQueue = Promise.resolve();
let pendingAttachments = 0, pendingImages = 0;
let composerDraftId = 0;
let activeAttachmentController = null;
const composerImages = [];
function refreshAttachments() {
  const tray = $('#composerImages');
  tray.hidden = !composerImages.length;
  tray.replaceChildren(...composerImages.map((part,index) => {
    const tile = document.createElement('div');
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'remove-image';
    remove.setAttribute('aria-label', t('Remove image {index}', {index:index + 1}));
    remove.innerHTML = codexIcon('x');
    remove.onclick = () => {
      composerImages.splice(index, 1);
      drafts.save();
      refreshAttachments();
    };
    tile.append(imageButton(part, t('Image')), remove);
    return tile;
  }));
  resizePrompt();
}
const drafts = composerDrafts($('#prompt'), refreshAttachments, () => toast(t('Draft storage unavailable')), composerImages);
function hasComposerInput() {
  return composerImages.length > 0 || !!$('#prompt').value.trim();
}
const queue = messageQueue($('#messageQueue'), {
  rpc, t, toast, previewSteer, current: () => state.active?.id, turn: activeTurnId, sync: () => scheduleActiveThreadSync(0),
  focus: () => $('#prompt').focus({preventScroll:true}),
  async recover(threadId, content) {
    await drafts.append(content, threadId === state.active?.id ? undefined : 'thread:' + threadId);
    if (threadId !== state.active?.id) return;
    closeComposerAutocomplete();
    const input = $('#prompt');
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollTop = input.scrollHeight;
  },
});
let suspendedMentions;
const historyActions = messageActions({
  t, toast, rpc, drafts, commandDialog, input:$('#prompt'), images:composerImages,
  current:() => state.active?.id, running:() => !!activeTurnId() || state.active?.status?.type === 'active' || state.active?.sidebarStatus?.type === 'active',
  attachmentsPending:() => pendingAttachments > 0, refresh:refreshThreadsSoon,
  composerChanged(editing) {
    if (editing) voice.leave();
    beginAttachmentScope();
    closeComposerAutocomplete();
    if (editing) suspendedMentions = state.composerMentions;
    state.composerMentions = editing ? [] : suspendedMentions || [];
    renderContextTray();
  },
  sendParams({text, images}) {
    const parts = images.slice();
    if (text) parts.push({type:'text', text});
    return turnParams(parts, newMessageId(), state.selectedModel, $('#effortSelect').value, state.fast ? 'priority' : null);
  },
  reload(id) {
    state.tokenUsage.delete(id);
    return openThread(id, null, 'revert');
  },
  async forked(thread) {
    modelPrefs.save(thread.id,modelChoice(),true);
    addStartedThread(thread);
    renderThreads();
    await openThread(thread.id);
  },
});
function openNewDraft() {
  queue.clear();
  drafts.open('new:' + (state.projectless ? '~' : $('#projectPath').textContent));
}

function beginComposerDraft() {
  voice.leave();
  historyActions.reset();
  suspendedMentions = null;
  beginAttachmentScope();
}
function beginAttachmentScope() {
  resetQuote();
  composerDraftId++;
  activeAttachmentController?.abort();
}
function syncAttachmentControls() {
  historyActions.sync();
  const uploading = pendingAttachments > 0;
  attachmentButton.disabled = uploading;
  if(uploading){if(attachmentButton.getAttribute('aria-busy')!=='true')beginPending(attachmentButton)}else endPending(attachmentButton);
  attachmentButton.setAttribute('aria-label',t(pendingImages?'Reading images…':uploading?'Uploading attachments…':'Attach files'));
  const stopAvailable = !pendingImages && Boolean(activeTurnId()) && !hasComposerInput();
  $('#sendButton').disabled = uploading && !stopAvailable;
}

attachmentButton.onclick = () => attachmentInput.click();
attachmentInput.onchange = () => {
  const files = [...attachmentInput.files];
  attachmentInput.value = '';
  queueAttachments(files);
};
$('#prompt').addEventListener('paste', event => {
  const clipboard = event.clipboardData;
  if (!clipboard) return;
  const isImage = file => file?.type.startsWith('image/');
  const images = [...clipboard.files].filter(isImage);
  const files = images.length ? images : [...clipboard.items]
    .filter(item => item.kind === 'file' && item.type.startsWith('image/'))
    .map(item => item.getAsFile()).filter(isImage);
  if (!files.length) return;
  event.preventDefault();
  queueAttachments(files);
});
function queueAttachments(files) {
  if (!files.length) return;
  const draftId = composerDraftId;
  const draftIsCurrent = () => composerDraftId === draftId;
  const hasImages = files.some(isImageFile);
  if (hasImages) pendingImages++;
  pendingAttachments++;
  syncAttachmentControls();
  attachmentQueue = attachmentQueue.then(async () => {
    const controller = new AbortController();
    activeAttachmentController = controller;
    try { await prepareAttachments(files, draftIsCurrent, controller.signal); }
    finally { if (activeAttachmentController === controller) activeAttachmentController = null; }
  }).finally(() => {
    if (hasImages) pendingImages--;
    pendingAttachments--;
    syncAttachmentControls();
  });
}
async function prepareAttachments(files, draftIsCurrent, signal) {
  const prompt = $('#prompt');
  for (const file of files) {
    if (!draftIsCurrent()) break;
    try {
      if (isImageFile(file)) {
        const limit = t('Images must total 25 MB or less');
        if (file.size > maxImageBytes) throw new Error(limit);
        const part = await readImage(file,signal).catch(()=>{throw new Error(t('Image unavailable'))});
        if (!draftIsCurrent()) break;
        const encodedSize = composerImages.reduce((n,img)=>n + (img.url?.length || 0),part.url.length);
        if (encodedSize > Math.ceil(maxImageBytes / 3) * 4 + 1024) throw new Error(limit);
        composerImages.push(part);
        drafts.save();
        refreshAttachments();
        continue;
      }
      const response = await apiFetch(`/api/files/upload?name=${encodeURIComponent(file.name)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/octet-stream' },
        body: file,
        signal,
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.path) {
        const message = response.status === 404
          ? 'The server does not support uploads. Restart Codex WebUI and reload the page.'
          : `Upload failed (HTTP ${response.status})`;
        throw new Error(result?.error || message);
      }
      if (!draftIsCurrent()) break;
      prompt.value += `${prompt.value ? '\n' : ''}Attached file: ${JSON.stringify(result.path)}`;
      drafts.save();
      refreshAttachments();
    } catch (error) {
      if (error?.name === 'AbortError' || !draftIsCurrent()) break;
      toast(`${file.name}: ${error.message}`);
    }
  }
}

function newMessageId(){
  return crypto.randomUUID?.() ?? crypto.getRandomValues(new Uint32Array(4)).join('-');
}
function turnParams(parts, clientUserMessageId, model, effort, serviceTier) {
  return {threadId:state.active.id, clientUserMessageId, input:parts, model, serviceTier,
      effort, cwd:state.active.cwd, ...permissionTurnPolicy(state.active.cwd),
      ...(planOverrides.has(state.active.id) ? {collaborationMode:collaborationSettings(state.planMode,model,effort)} : {})};
}
let startingDraft;
async function startComposerThread(model, effort, serviceTier, draft, originChanged) {
  const ticket = startingDraft = composerDraftId;
  try {
    const startingProjectless = state.projectless, cwd = $('#projectPath').textContent.replace(/^~/, state.config.home);
    const res = await rpc('thread/start', {cwd, model, serviceTier, ...permissionThreadPolicy(), sessionStartSource:'startup'});
    if (originChanged()) return false;
    state.active = addStartedThread({...res.thread, projectless:startingProjectless});
    scheduleWatch();
    modelPrefs.save(state.active.id,{model,effort,fast:serviceTier==='priority'},true);
    renderModels();
    if(state.planMode)planOverrides.set(state.active.id,true);
    draft.created(state.active.id);
    rememberActiveThread(state.active.id);
    renderContextUsage();
    renderHeader();
    renderThreads();
    syncSidebarSelection(true);
    $('#conversation').innerHTML = '';
    return true;
  } finally {
    if (startingDraft === ticket) startingDraft = undefined;
  }
}

const voice = installVoice({
  rpc, t, toast, runtime,
  target: () => ({
    environment: chatEnvironments().find(env => env.id === runtime)?.label || runtime,
    title: state.active ? titleOf(state.active) : t('New task'),
  }),
  connected:() => state.connected,
  socketReady:() => state.ws?.readyState === WebSocket.OPEN,
  permission:() => state.permissionMode + '/' + state.planMode,
  permissionLabel:() => t(state.planMode ? 'Plan mode' : selectedPermission().label),
  async prepare(isCurrent) {
    if (historyActions.pending || historyActions.editing || startingDraft === composerDraftId ||
        $('#conversation').getAttribute('aria-busy') === 'true') return;
    const draftId = composerDraftId, id = state.active?.id;
    const changed = () => !isCurrent() || draftId !== composerDraftId || (id && state.active?.id !== id);
    const model = state.selectedModel, effort = $('#effortSelect').value, serviceTier = state.fast ? 'priority' : null;
    if (!id) {
      resetActiveThreadSync();
      if (!await startComposerThread(model, effort, serviceTier, drafts.submitting(), changed)) return;
    } else if (!await resumeActiveThread()) return;
    if (changed()) return;
    return {threadId:state.active.id, settings:{model, effort, serviceTier, ...permissionTurnPolicy(state.active.cwd),
      ...(planOverrides.has(state.active.id) ? {collaborationMode:collaborationSettings(state.planMode,model,effort)} : {})}};
  },
});
async function submitPrompt(event, {steer = false} = {}) {
  event.preventDefault();
  const input = $('#prompt'), text = input.value.trim(), turnId = activeTurnId();
  if (historyActions.pending) return;
  if (historyActions.editing) return historyActions.resend();
  if (startingDraft === composerDraftId) return;
  const command=submittedCommand(text);
  if(command)return runComposerCommand(command);
  closeComposerAutocomplete();
  closePermissionMenu();
  const originThreadId = state.active?.id, draftId = composerDraftId;
  const originChanged = () => draftId !== composerDraftId || (originThreadId && state.active?.id !== originThreadId);
  const empty = !hasComposerInput();
  if (steer && empty) return;
  if (pendingImages || (pendingAttachments && !(turnId && empty))) return;
  if (turnId && empty && originThreadId) {
    try { await rpc('turn/interrupt', {threadId:originThreadId, turnId}); }
    catch (error) {
      if (originChanged()) return;
      if (bridgeErrorCode(error) === NO_ACTIVE_TURN) {
        if (activeTurnId() === turnId) setActiveTurnId('');
        scheduleActiveThreadSync(0);
      } else if (!error?.silentTransportSwitch) toast(t(threadInputErrorMessage(error)), 5200);
    }
    return;
  }
  if (empty) return;
  // Keep the selected model and speed together across asynchronous start/resume.
  const model=state.selectedModel, effort=$('#effortSelect').value, serviceTier=state.fast?'priority':null;
  readingHistory = false;
  if (!state.active) resetActiveThreadSync();
  const draft = drafts.submitting(), mentions = state.composerMentions;
  const parts = composerImages.splice(0);
  if (text) parts.push({type:'text', text});
  input.value = '';
  state.composerMentions = [];
  renderContextTray();
  refreshAttachments();
  const clientUserMessageId = newMessageId();
  let optimisticId;
  try {
    if (!state.active) {
      if (!await startComposerThread(model, effort, serviceTier, draft, originChanged)) return;
    } else if (state.active.canAcceptDirectInput !== true) {
      await resumeActiveThread();
      if (originChanged()) return;
    }
    if (originThreadId && (turnId || activeTurnId() || state.active.status?.type === 'active')) {
      if (steer) {
        // The thread can report active before its turn ID arrives.
        if (!turnId && !activeTurnId()) await syncActiveThread();
        if (originChanged()) return;
        const expectedTurnId = turnId || activeTurnId();
        if (!expectedTurnId) throw createBridgeError('No active turn', NO_ACTIVE_TURN);
        await steerTurn(originThreadId, expectedTurnId, parts, clientUserMessageId);
        draft.accepted();
        if (!originChanged()) scheduleActiveThreadSync(0);
        return;
      }
      // The app server also drains the queue if the turn finishes during this request.
      const params = {threadId:originThreadId, clientUserMessageId, input:parts, serviceTier, model, effort};
      try { await rpc('thread/queue/add', params); }
      catch (error) {
        if (originChanged() || bridgeErrorCode(error) !== THREAD_NOT_FOUND) throw error;
        await resumeActiveThread();
        if (originChanged()) return;
        await rpc('thread/queue/add', params);
      }
      modelPrefs.save(originThreadId,{model,effort,fast:serviceTier==='priority'},true);
      draft.accepted();
      if (!originChanged()) {
        queue.refresh();
        scheduleActiveThreadSync(0);
      }
      return;
    }
    optimisticId = 'local-' + clientUserMessageId;
    upsertItem({id:optimisticId, type:'userMessage', content:parts, startedAtMs:Date.now()}, 'optimistic');
    const sent = await rpc('turn/start', turnParams(parts, clientUserMessageId, model, effort, serviceTier));
    if(originThreadId)modelPrefs.save(originThreadId,{model,effort,fast:serviceTier==='priority'},true);
    draft.accepted();
    if (sent?.queuedSubmission && !originChanged()) {
      state.items.get(optimisticId)?.remove();
      state.items.delete(optimisticId);
      queue.refresh();
      scheduleActiveThreadSync(0);
    }
  } catch (error) {
    if (originChanged()) return;
    if (steer && bridgeErrorCode(error) === NO_ACTIVE_TURN) scheduleActiveThreadSync(0);
    if (optimisticId) {
      state.items.get(optimisticId)?.remove();
      state.items.delete(optimisticId);
    }
    if (draft.restore()) {
      state.composerMentions = mentions;
      renderContextTray();
    }
    if (!error?.silentTransportSwitch) toast(t(threadInputErrorMessage(error)), 5200);
  }
}
function threadSummarySignature(threads){return JSON.stringify(threads.map(thread=>[thread.id,thread.name,thread.preview,thread.updatedAt,thread.recencyAt,thread.status,thread.sidebarStatus,thread.cwd,thread.sidebarProject]))}
function applyThreadSummaries(threads){
  const previousKey=currentSidebarProjectKey();
  // Recency has second precision. Preserve the previous order for ties,
  // including when a poll returns the same threads in a different order.
  const positions=new Map(state.threads.map((thread,index)=>[thread.id,index]));
  threads.sort((a,b)=>threadRecency(b)-threadRecency(a)||
    (positions.get(a.id)??positions.size)-(positions.get(b.id)??positions.size));
  const nextSignature=threadSummarySignature(threads),changed=nextSignature!==threadListSignature;
  threadListSignature=nextSignature;
  state.threads=threads;
  const summary=state.active&&threads.find(thread=>thread.id===state.active.id);
  if(summary){
    const {turns,status:previousStatus}=state.active;
    state.active={...state.active,...summary,sidebarProject:summary.sidebarProject,turns};
    historyActions.sync();
    if(previousStatus?.type==='notLoaded')void subscribeToLoadedThread(summary);
    if(summary.status?.type==='active' && (!remoteRuntime(runtime) || previousStatus?.type!=='active' || !activeTurnId()))
      scheduleActiveThreadSync(0);
  }
  if(changed||previousKey!==currentSidebarProjectKey())renderThreads();
}
function scheduleThreadListRefresh(delay=listInterval(runtime,false,document.hidden)){
  clearTimeout(threadListTimer);
  if(!document.hidden && delay!==null)threadListTimer=setTimeout(refreshThreadList,delay);
}
async function refreshThreadList(){if(document.hidden)return;if(threadListInFlight){scheduleThreadListRefresh(1000);return}threadListInFlight=true;try{const result=await readSidebar();applyThreadSummaries(result.data||[])}catch{}finally{threadListInFlight=false;scheduleThreadListRefresh()}}
function refreshThreadsSoon(){scheduleThreadListRefresh(600)}
function resetActiveThreadSync(){finishConversationRead();activeThreadSyncGeneration++;clearTimeout(activeThreadSyncTimer);activeThreadSyncTimer=null;activeThreadSyncSignature=''}
function scheduleActiveThreadSync(delay=historyDelay()){
  clearTimeout(activeThreadSyncTimer);
  if(!state.active || document.hidden || delay===null)return;
  activeThreadSyncTimer=setTimeout(()=>syncActiveThread(delay>0),delay);
}
async function latestThreadTurn(threadId){try{const live=await rpc('host/thread/live',{threadId});if(live?.active&&live.turn)return live.turn}catch{}try{const result=await rpc('thread/turns/list',{threadId,limit:1,sortDirection:'desc',itemsView:'full'});return result.data?.[0]||null}catch{const result=await rpc('thread/read',{threadId,includeTurns:true});return result.thread?.turns?.at(-1)||null}}
function activeTurnId(){return $('#sendButton')?.dataset.turnId||''}
function syncComposerSubmitState(){const button=$('#sendButton');if(!button)return;const mode=!historyActions.editing&&activeTurnId()?(hasComposerInput()?'queue':'stop'):'send',label=mode==='stop'?'Stop':mode==='queue'?'Queue message':'Send message';button.dataset.submitMode=mode;button.classList.toggle('stop',mode==='stop');button.classList.toggle('queue',mode==='queue');button.innerHTML=codexIcon(mode==='stop'?'square':'arrowUp');button.title=t(label);button.setAttribute('aria-label',t(label));syncAttachmentControls()}
let workingTimer;
function workingTitle(turn) {
  if(turn.querySelector('.approval-card'))return t('Waiting for approval');
  if(turn.querySelector('.context-compaction[data-active]'))return t('Compacting context…');
  if(turn.querySelector('.question-card:not([hidden])'))return t('Waiting for your answer');
  const items=state.activityItems.get(turn.dataset.turnId);
  let tool;
  if(items){
    for(const item of Array.from(items.values()).reverse()){
      if(item.type==='reasoning'){
        const heading=workingHeading(item.summary);
        if(heading)return heading;
      }else if(!tool&&['inProgress','running','pendingInit'].includes(item.status)){
        tool=activityPreview(item,summarizeActivity(item));
      }
    }
  }
  return turn.dataset.planStep||tool||t('Working');
}
function refreshWorkingIndicator(turn){
  const pending=turn?.querySelectorAll('.steer-status');
  if(pending?.length){
    const items=state.activityItems.get(turn.dataset.turnId);
    const busy=items && [...items.values()].some(item=>!['reasoning','plan'].includes(item.type) &&
      ['inProgress','running','pendingInit'].includes(item.status));
    const hint=t(busy?'Will steer after the current tool call finishes':'Waiting to steer…');
    for(const node of pending)if(node.textContent!==hint)node.textContent=hint;
  }
  const indicator=turn?.querySelector('.turn-working');
  if(!indicator)return;
  const label=indicator.querySelector('.working-title'),title=workingTitle(turn);
  if(label.textContent!==title){
    label.textContent=title;
    label.title=title;
  }
  tickWorkingClock(turn,indicator);
}
function tickWorkingClock(turn,indicator){
  const clock=indicator.querySelector('time'),start=Number(turn.dataset.startedAtMs);
  const elapsed=formatWorkedDuration(Date.now()-start);
  clock.hidden=!elapsed;
  if(elapsed&&clock.textContent!==elapsed)clock.textContent=elapsed;
}
function syncTurnWorkingIndicator(){
  const root=$('#conversation'),current=root.querySelector('.turn-working');
  const turnId=state.connected?activeTurnId():'';
  const previousTurn=current?.closest('[data-turn-id]');
  if(current&&previousTurn?.dataset.turnId===turnId){
    refreshWorkingIndicator(previousTurn);
    return;
  }
  clearInterval(workingTimer);
  current?.remove();
  if(previousTurn&&!previousTurn.querySelector('.turn-event-stream > *, .turn-final-slot > *'))previousTurn.remove();
  if(!turnId)return;
  const turn=ensureTurnTimeline(turnId,root);
  const indicator=document.createElement('div');
  indicator.className='turn-working';
  indicator.setAttribute('role','status');
  indicator.dataset.i18nIgnore='';
  indicator.innerHTML='<span class="turn-working-spinner" aria-hidden="true"></span><span class="working-title"></span><time aria-hidden="true" hidden></time>';
  turn.append(indicator);
  refreshWorkingIndicator(turn);
  workingTimer=setInterval(()=>tickWorkingClock(turn,indicator),1000);
}
function setActiveTurnId(turnId=''){const button=$('#sendButton');if(!button)return;const previous=button.dataset.turnId;button.dataset.turnId=turnId||'';if(previous!==turnId&&!$('#messageQueue').hidden)queue.refresh();if(previous&&previous!==turnId)syncAsyncQuestions(previous,false);if(turnId)syncAsyncQuestions(turnId,true);syncComposerSubmitState();syncTurnWorkingIndicator()}
function syncTurnRuntime(turn){const active=turn?.status==='inProgress';if(active)setActiveTurnId(turn.id);else if(activeTurnId()===turn?.id)setActiveTurnId('')}
function syncTurnSnapshot(turn,threadId=state.active?.id,preserve=null){if(!turn||!threadId||threadId!==state.active?.id)return false;const root=$('#conversation'),nearBottom=nearConversationBottom(root),turns=state.active.turns||[],index=turns.at(-1)?.id===turn.id?turns.length-1:turns.findIndex(existing=>existing.id===turn.id);if(index<0)turns.push(turn);else turns[index]=turn;state.active.turns=turns;root.querySelectorAll('.conversation-loading').forEach(node=>node.remove());renderTurn(turn,root,preserve);syncTurnRuntime(turn);if(nearBottom){readingHistory=false;scrollBottom()}return true}
function syncActiveThread(periodic=false){
  if(activeThreadSyncPromise){
    if(activeThreadSyncPromiseGeneration===activeThreadSyncGeneration && periodic)return activeThreadSyncPromise;
    return activeThreadSyncPromise.then(()=>syncActiveThread(periodic));
  }
  activeThreadSyncPromiseGeneration=activeThreadSyncGeneration;
  activeThreadSyncPromise=runActiveThreadSync(periodic).finally(()=>{activeThreadSyncPromise=null});
  return activeThreadSyncPromise;
}
async function runActiveThreadSync(periodic){
  if(document.hidden && periodic)return;
  if(!state.active){scheduleActiveThreadSync();return}
  const generation=activeThreadSyncGeneration,threadId=state.active.id;
  const current=()=>generation===activeThreadSyncGeneration && threadId===state.active?.id;
  let nextDelay=historyDelay();
  try{
    if(historyEnabled()){
      const base=historyBase;
      const active=!!activeTurnId() || base?.turn?.status==='inProgress' ||
        (state.active.sidebarStatus||state.active.status)?.type==='active';
      const reply=await readHistory({op:'sync',threadId,periodic:periodic && remoteRuntime(runtime),turnId:base?.turn?.id,active,stamp:base?.stamp,revision:base?.revision});
      if(!current())return;
      if(reply.unchanged){
        if(reply.revision)nextDelay=historyDelay(true);
        return;
      }
      if(Array.isArray(reply.data)){
        const page=historyResult(reply);
        historyBase=page.base;
        previews.save(threadId,reply);
        // Bring back every missed turn in the page on reconnect. Keep older
        // loaded pages and any process the user already expanded.
        const loaded=state.active.turns||[];
        const last=loaded.at(-1);
        const index=last?page.turns.findIndex(turn=>turn.id===last.id):-1;
        if(last && index<0 && !activeTurnId()){
          await openThread(threadId,null,'revert');
          return;
        }
        for(const turn of page.turns.slice(Math.max(0,index))){
          if(turn.id===last?.id && turn.status==='completed' && last.status==='completed' &&
              turn.process && !processes.has(turn.id))continue;
          syncTurnSnapshot(turn,threadId);
        }
        if(page.base.revision)nextDelay=historyDelay(true);
        return;
      }
      const turn=applyHistoryUpdate(base,reply);
      if(!turn){historyBase=null;nextDelay=0;return}
      historyBase={turn,revision:reply.revision};
      // Appended and in-place updates keep the existing rows and selection.
      // A reorder requires the full reconciliation path.
      const previous=base?.turn?.items;
      let preserve=null;
      if(reply.base && previous && previous.every((item,i)=>item.id===turn.items[i]?.id)){
        preserve=new Set(previous.filter((item,i)=>item===turn.items[i]).map(item=>item.id));
        if(turn.items.length>previous.length){
          const last=previous.findLast(item=>item.type==='agentMessage');
          if(last && last.phase!=='commentary')preserve.delete(last.id);
        }
      }
      syncTurnSnapshot(turn,threadId,preserve);
      nextDelay=historyDelay(true);
      return;
    }
    const turn=await latestThreadTurn(threadId);
    if(!current()||!turn)return;
    const signature=JSON.stringify(turn);
    nextDelay=turn.status==='inProgress'?historyDelay(true):historyDelay();
    if(signature!==activeThreadSyncSignature){activeThreadSyncSignature=signature;syncTurnSnapshot(turn,threadId)}
  }catch{}finally{
    if(current())scheduleActiveThreadSync(nextDelay);
  }
}
const refreshPromptHighlight=attachPromptHighlight($('#prompt'),$('#promptHighlight'));
function resizePrompt(){const e=$('#prompt');e.style.height='auto';e.style.height=Math.min(190,e.scrollHeight)+'px';refreshPromptHighlight();syncComposerSubmitState()}
function scrollBottom(){
  requestAnimationFrame(()=>{
    const root=$('#conversation');
    const selection=window.getSelection();
    if(!readingHistory && (selection?.isCollapsed || !root.contains(selection?.anchorNode)))root.scrollTop=root.scrollHeight;
  });
}
let openingObserver;
function stopOpeningFollow() {
  openingObserver?.disconnect();
  openingObserver = null;
}
function scrollOpenedThreadToBottom() {
  stopOpeningFollow();
  const root = $('#conversation');
  readingHistory = false;
  // Images, fonts, the queue and native drafts can all settle after first paint.
  const follow = () => {
    if (readingHistory || root.scrollTop < historyScrollTop - 1) return stopOpeningFollow();
    root.scrollTop = root.scrollHeight;
    historyScrollTop = root.scrollTop;
  };
  historyScrollTop = 0;
  follow();
  openingObserver = new ResizeObserver(follow);
  openingObserver.observe(root);
  for (const item of root.children) openingObserver.observe(item);
}
function formatAge(ts){const s=Math.max(0,Date.now()/1000-ts);if(s<60)return'now';if(s<3600)return Math.floor(s/60)+'m';if(s<86400)return Math.floor(s/3600)+'h';return new Date(ts*1000).toLocaleDateString(undefined,{month:'short',day:'numeric'})}
function escapeHtml(v=''){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function toast(text,duration=2200){const e=$('#toast');e.textContent=text;e.classList.add('show');clearTimeout(toast.t);toast.t=setTimeout(()=>e.classList.remove('show'),duration)}
function syncSummaryPanel(){const workspace=state.projectless?'No project':($('#projectName').textContent||'Local workspace');$('#summaryWorkspace').textContent=workspace;$('#summaryBranch').textContent=state.projectless?'':state.active?.source==='remote'?'Remote workspace':'Local workspace'}
function overlayPanelsEnabled(){return matchMedia('(max-width:1200px)').matches}
function setOverlayBackgroundInert(inert){
  $('.topbar').inert=inert;
  $('#sidebar').inert=inert||$('#sidebar').hidden||(document.documentElement.matches('.mobile-device:not(.mobile-wide)')&&!document.body.classList.contains('mobile-sidebar-open'));
  const contentInert=inert||document.body.classList.contains('mobile-sidebar-open');
  $('.conversation-shell').inert=contentInert;
  $('.bottom-panel').inert=contentInert||$('.bottom-panel').hidden;
}
function focusPanel(panel,closeButton){if(!overlayPanelsEnabled())return;setOverlayBackgroundInert(true);panel.setAttribute('aria-modal','true');requestAnimationFrame(()=>closeButton.focus())}
function restorePanelFocus(panel,target){panel.setAttribute('aria-modal','false');if(!document.body.classList.contains('side-panel-open')&&!document.body.classList.contains('summary-panel-open'))setOverlayBackgroundInert(false);if(overlayPanelsEnabled()&&target?.isConnected)requestAnimationFrame(()=>target.focus())}
function syncOverlayPanelMode(){const overlay=overlayPanelsEnabled(),sideOpen=document.body.classList.contains('side-panel-open'),summaryOpen=document.body.classList.contains('summary-panel-open');setOverlayBackgroundInert(overlay&&(sideOpen||summaryOpen));$('#sidePanel').setAttribute('aria-modal',String(overlay&&sideOpen));$('#summaryPanel').setAttribute('aria-modal',String(overlay&&summaryOpen));if(overlay){const panel=summaryOpen?$('#summaryPanel'):sideOpen?$('#sidePanel'):null,close=summaryOpen?$('#closeSummaryPanel'):sideOpen?$('#closeSidePanel'):null;if(panel&&close&&!panel.contains(document.activeElement))requestAnimationFrame(()=>close.focus())}renderChanges()}
function setBrowserStatus(text,tone='ready'){const status=$('#browserStatus');status.dataset.tone=tone;$('#browserStatusText').textContent=text}
function updateBrowserControls(){const current=browserState.history[browserState.index]||'';$('#browserBack').disabled=browserState.index<=0;$('#browserForward').disabled=browserState.index<0||browserState.index>=browserState.history.length-1;$('#browserRefresh').disabled=!current;for(const link of [$('#browserOpenExternal'),$('#browserNoticeExternal')]){link.hidden=!current;if(current)link.href=current}}
function showBrowserNotice(title,description){$('#browserNoticeTitle').textContent=title;$('#browserNoticeDescription').textContent=description;$('#browserNotice').hidden=false;$('#browserLoading').hidden=true;endPending($('#browserFrameShell'));setBrowserStatus(title,'error')}
function finishBrowserLoad(requestId){if(requestId!==browserState.loadRequest)return;clearTimeout(browserState.loadTimer);$('#browserLoading').hidden=true;$('#browserNotice').hidden=true;endPending($('#browserFrameShell'));setBrowserStatus('Loaded. If the page is blank, the site may block embedding.','loaded')}
function navigateBrowser(value,{push=true}={}){const result=normalizeBrowserUrl(value);if(result.error){showBrowserNotice('Invalid address',result.error);$('#browserUrl').setAttribute('aria-invalid','true');return false}const url=result.url;$('#browserUrl').removeAttribute('aria-invalid');$('#browserUrl').value=url;if(push&&browserState.history[browserState.index]!==url){browserState.history=browserState.history.slice(0,browserState.index+1);browserState.history.push(url);browserState.index=browserState.history.length-1}const requestId=++browserState.loadRequest,frame=$('#browserFrame');clearTimeout(browserState.loadTimer);$('#browserEmpty').hidden=true;$('#browserNotice').hidden=true;$('#browserLoading').hidden=false;frame.hidden=false;frame.setAttribute('sandbox',browserSandboxFor(url,location.href));beginPending($('#browserFrameShell'));setBrowserStatus('Loading page...','loading');updateBrowserControls();frame.onload=()=>finishBrowserLoad(requestId);frame.onerror=()=>requestId===browserState.loadRequest&&showBrowserNotice('Page could not be loaded','The site did not complete the embedded request. Open it externally to continue.');frame.src=url;browserState.loadTimer=setTimeout(()=>{if(requestId===browserState.loadRequest)showBrowserNotice('Page may have blocked embedding','This site did not finish loading in the panel. It may block embedded browsers; you can open it externally instead.')},10000);return true}
function moveBrowserHistory(delta){const next=browserState.index+delta;if(next<0||next>=browserState.history.length)return;browserState.index=next;navigateBrowser(browserState.history[next],{push:false});updateBrowserControls()}
function openBrowserPanel(){const tab=$('#utilityTab');tab.textContent='Browser';tab.dataset.sidePanelTab='browser';tab.hidden=false;setSidePanelOpen(true,false);setSidePanelView('browser','Browser');updateBrowserControls();if(browserState.index<0&&!overlayPanelsEnabled())requestAnimationFrame(()=>$('#browserUrl').focus())}
function setSidePanelView(view,title){const launcher=view==='launcher',review=view==='review',files=view==='files',browser=view==='browser',terminal=view==='terminal',sideTask=view==='side-task';$('#sidePanelLauncher').hidden=!launcher;$('#reviewPanelContent').hidden=!review;$('#browserPanel').hidden=!browser;$('#sideTerminalPanel').hidden=!terminal;$('#sideTaskPanel').hidden=!sideTask;$('#filesPanel').hidden=!files;for(const tab of document.querySelectorAll('.side-panel-tab')){const selected=tab.dataset.sidePanelTab===view;tab.classList.toggle('active',selected);tab.setAttribute('aria-selected',String(selected))}$('#newTab').hidden=false;if(review)$('#reviewTab').hidden=false;if(files||browser||terminal||sideTask)$('#utilityTab').hidden=false;$('#sidePanelTitle').textContent=title||(launcher?'New tab':review?'Review':$('#utilityTab').textContent);renderChanges();if(files)renderSideFiles(true);if(terminal)requestAnimationFrame(()=>{initializeTerminal(terminalStates.side);fitTerminal(terminalStates.side);terminalStates.side.term?.focus()});if(sideTask)renderSideTasks();if(overlayPanelsEnabled()&&document.body.classList.contains('side-panel-open'))requestAnimationFrame(()=>$('#closeSidePanel').focus())}
async function openReviewPanel(review=null){
  if(!review){
    const latest=state.active?.turns?.findLast(turn=>processes.get(turn.id)?.files || state.turnDiffs.has(turn.id));
    if(latest && processes.has(latest.id) && !await fetchProcess(latest.id))return;
    if(latest)review=state.turnDiffs.get(latest.id);
  }
  state.activeReview=review||[...state.turnDiffs.values()].at(-1)||state.activeReview;setSidePanelOpen(true,false);setSidePanelView('review','Review')}
let sideFilesRoot;
let sideFilesController;
function showFileTreeStatus(container,message,pending=false){
  const status=document.createElement('div');
  status.className='files-tree-status'+(pending?' inline-pending':'');
  status.setAttribute('role','status');
  status.textContent=t(message);
  container.replaceChildren(status);
}
async function loadFileTreeLevel(container,root,path,signal){
  const finish=beginPending(container);
  showFileTreeStatus(container,'Loading files…',true);
  try{
    const query=new URLSearchParams({workspaceRoot:root,path});
    const response=await apiFetch(`/api/folders?${query}`,{signal,cache:'no-store'});
    if(!response.ok)throw new Error('Could not load files');
    const {folders,files=[]}=await response.json();
    if(signal.aborted)return false;
    const entries=document.createDocumentFragment();
    for(const folder of folders){
      const directory=document.createElement('details');
      const summary=document.createElement('summary');
      summary.className='files-tree-row';
      summary.innerHTML=`${codexIcon('chevronRight','files-tree-chevron')}${codexIcon('folderOpen')}<span>${escapeHtml(folder.name)}</span>`;
      const children=document.createElement('div');
      children.className='files-tree-children';
      directory.append(summary,children);
      directory.ontoggle=async()=>{
        if(!directory.open||directory.dataset.loaded||signal.aborted)return;
        directory.dataset.loaded='true';
        if(!await loadFileTreeLevel(children,root,folder.path,signal))delete directory.dataset.loaded;
      };
      entries.append(directory);
    }
    for(const file of files){
      const link=document.createElement('a');
      link.className='files-tree-row files-tree-file';
      link.href=localDownloadUrl(encodeURIComponent(file.path),root);
      link.download=file.name;
      link.innerHTML=`${codexIcon('file')}<span>${escapeHtml(file.name)}</span>`;
      entries.append(link);
    }
    if(entries.childNodes.length)container.replaceChildren(entries);
    else showFileTreeStatus(container,'This folder is empty');
    return true;
  }catch{
    if(!signal.aborted)showFileTreeStatus(container,'Could not load files');
    return false;
  }finally{finish()}
}
function renderSideFiles(force=false){
  if($('#filesPanel').hidden||$('#sidePanel').hidden)return;
  const root=state.active
    ? (state.active.projectless?null:state.active.cwd)
    : (state.projectless?null:state.workspaceContext?.cwd);
  if(!force&&root===sideFilesRoot)return;
  sideFilesRoot=root;
  sideFilesController?.abort();
  const heading=$('#filesPanelRoot'),tree=$('#filesTree');
  heading.hidden=!root;
  heading.textContent=root?shortPath(root):'';
  heading.title=root||'';
  if(!root){showFileTreeStatus(tree,'No project folder for this chat');return}
  sideFilesController=new AbortController();
  loadFileTreeLevel(tree,root,root,sideFilesController.signal);
}
function openUtilityPanel(kind){
  if(kind==='browser'){openBrowserPanel();return}
  const title={terminal:'Terminal','side-task':'Side tasks',files:'Files'}[kind];
  if(!title)return;
  const tab=$('#utilityTab');
  tab.textContent=t(title);
  tab.dataset.sidePanelTab=kind;
  setSidePanelOpen(true,false);
  setSidePanelView(kind,t(title));
}
function setSidePanelOpen(open,reset=true){const panel=$('#sidePanel'),trigger=$('#toggleSidePanel'),wasOpen=!panel.hidden;panel.inert=!open;if(open){setMobileSidebarOpen(false);setSummaryPanelOpen(false);if(!wasOpen){sidePanelReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:trigger;panel.hidden=false;document.body.classList.add('side-panel-open');trigger.setAttribute('aria-pressed','true');trigger.setAttribute('aria-expanded','true')}if(reset)setSidePanelView('launcher','New tab');if(!wasOpen)focusPanel(panel,$('#closeSidePanel'))}else{panel.hidden=true;document.body.classList.remove('side-panel-open','review-split-open');trigger.setAttribute('aria-pressed','false');trigger.setAttribute('aria-expanded','false');restorePanelFocus(panel,sidePanelReturnFocus);sidePanelReturnFocus=null}}
function setSummaryPanelOpen(open){const panel=$('#summaryPanel'),trigger=$('#toggleSummaryPanel');panel.inert=!open;if(open){setMobileSidebarOpen(false);setSidePanelOpen(false,false);summaryPanelReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:trigger;panel.hidden=false;document.body.classList.add('summary-panel-open');trigger.setAttribute('aria-pressed','true');trigger.setAttribute('aria-expanded','true');syncSummaryPanel();focusPanel(panel,$('#closeSummaryPanel'))}else{panel.hidden=true;document.body.classList.remove('summary-panel-open');trigger.setAttribute('aria-pressed','false');trigger.setAttribute('aria-expanded','false');restorePanelFocus(panel,summaryPanelReturnFocus);summaryPanelReturnFocus=null}}
function closeImageViewer(){const dialog=$('#imageViewer');if(dialog.open)dialog.close()}
function openImageViewer(source,title='Image',path=''){const dialog=$('#imageViewer'),image=$('#imageViewerImage');imageViewerReturnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null;$('#imageViewerTitle').textContent=title||'Image';$('#imageViewerPath').textContent=path||title||'';$('#imageViewerError').hidden=true;image.hidden=false;image.alt=title||'';image.src=source;$('#imageViewerOriginal').href=source;if(!dialog.open)dialog.showModal();requestAnimationFrame(()=>$('#closeImageViewer').focus())}
const MAX_FILE_PREVIEW_BYTES=512*1024;
let filePreviewRequest;
async function readFilePreview(response){
  const reader=response.body.getReader(),decoder=new TextDecoder();
  let bytes=0,text='';
  while(true){
    const {value,done}=await reader.read();
    if(done)return {text:text+decoder.decode(),truncated:false};
    const remaining=MAX_FILE_PREVIEW_BYTES-bytes;
    if(value.byteLength>remaining){
      text+=decoder.decode(value.subarray(0,remaining));
      await reader.cancel();
      return {text,truncated:true};
    }
    bytes+=value.byteLength;
    text+=decoder.decode(value,{stream:true});
  }
}
function showFilePreviewText(container,text,lineStart,lineEnd){
  const pre=document.createElement('pre');
  pre.className='file-preview-text';
  container.replaceChildren(pre);
  const lines=lineStart?text.split('\n'):null;
  if(!lines||lineStart>lines.length){pre.textContent=text;return}
  const end=Math.max(lineStart,lineEnd||0),mark=document.createElement('mark');
  mark.textContent=lines.slice(lineStart-1,end).join('\n');
  const prefix=lineStart>1?lines.slice(0,lineStart-1).join('\n')+'\n':'';
  const suffix=end<lines.length?'\n'+lines.slice(end).join('\n'):'';
  pre.append(prefix,mark,suffix);
  mark.scrollIntoView({block:'center'});
}
function showHtmlPreview(container,mode,filename,source){
  // Untrusted documents get an opaque origin, no WebUI credentials or
  // network resources, and no access to the parent or its navigation.
  const policy="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; form-action 'none'; base-uri 'none'";
  const render=preview=>{
    mode.textContent=t(preview?'Source':'Preview');
    container.className=preview?'html-preview':'';
    if(!preview){showFilePreviewText(container,source);return}
    const frame=document.createElement('iframe');
    frame.title=filename;
    frame.sandbox='allow-scripts';
    frame.referrerPolicy='no-referrer';
    frame.srcdoc=`<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">`+source;
    container.replaceChildren(frame);
  };
  mode.hidden=false;
  mode.onclick=()=>render(!container.classList.contains('html-preview'));
  render(true);
}
async function openFilePreview(link){
  const url=URL.canParse(link.dataset.filePreview,location.origin)?new URL(link.dataset.filePreview,location.origin):null;
  if(!url)return;
  if(url.origin!==location.origin||url.pathname!=='/api/files/download')return;
  const dialog=$('#filePreview'),status=$('#filePreviewStatus'),content=$('#filePreviewContent');
  const path=link.dataset.fileReference||link.dataset.fileDownload||'';
  const filename=link.getAttribute('download')||path.split(/[\\/]/).at(-1)||t('File preview');
  const lineStart=Number(link.dataset.fileLineStart)||null,lineEnd=Number(link.dataset.fileLineEnd)||null;
  filePreviewRequest?.abort();
  const request=new AbortController();
  filePreviewRequest=request;
  $('#filePreviewTitle').textContent=filename;
  $('#filePreviewPath').textContent=path;
  const mode=$('#filePreviewMode');
  mode.hidden=true;
  mode.onclick=null;
  const download=$('#filePreviewDownload');
  download.href=url.href;
  download.download=filename;
  content.className='';
  content.replaceChildren();
  status.hidden=false;
  status.textContent=t('Loading preview…');
  const finish=beginPending(status);
  if(!dialog.open)dialog.showModal();
  dialog.querySelector('.file-preview-stage').scrollTop=0;
  try{
    const response=await apiFetch(url,{signal:request.signal,cache:'no-store'});
    if(request.signal.aborted)return;
    if(response.status===404){status.textContent=t('File missing or outside shared folders');return}
    if(!response.ok)throw new Error('Preview unavailable');
    const {text,truncated}=await readFilePreview(response);
    if(request.signal.aborted)return;
    status.hidden=!truncated&&Boolean(text);
    status.textContent=t(truncated?'Showing the first 512 KiB. Download for the full file.':'This file is empty');
    if(!truncated&&text&&!lineStart&&/\.html?$/i.test(filename)){
      showHtmlPreview(content,mode,filename,text);
    }else if(link.hasAttribute('data-file-markdown')&&!lineStart){
      content.className='message-text';
      content.innerHTML=renderFileMarkdown(text);
      renderDiagrams(content,t);
      for(const anchor of content.querySelectorAll('a[href]')){
        anchor.target='_blank';
        anchor.rel='noopener noreferrer';
      }
    }else showFilePreviewText(content,text,lineStart,lineEnd);
  }catch{
    if(request.signal.aborted)return;
    status.hidden=false;
    status.textContent=t('File preview could not be loaded');
  }finally{finish()}
}
$('#filePreview').addEventListener('click',event=>{if(event.target===event.currentTarget)event.currentTarget.close()});
$('#filePreview').addEventListener('close',()=>{
  if($('#filePreview').open)return;
  filePreviewRequest?.abort();
  $('#filePreviewMode').onclick=null;
  $('#filePreviewContent').replaceChildren();
});
function currentTerminalCwd(){const path=state.active?.cwd||preferences.getItem('codex-webui-project')||state.config.defaultCwd||$('#projectPath').textContent||'.';return path.startsWith('~')?state.config.home+path.slice(1):path}
function terminalIsVisible(terminalState){const host=$(`#${terminalState.hostId}`),panel=$(`#${terminalState.panelId}`);return host&&!host.hidden&&panel&&!panel.hidden}
function fitTerminal(terminalState){const host=$(`#${terminalState.hostId}`);if(!terminalState.fit||!terminalIsVisible(terminalState)||host.clientWidth<1||host.clientHeight<1)return;try{terminalState.fit.fit()}catch{}}
function sendTerminalResize(terminalState){const ws=terminalState.ws,term=terminalState.term;if(ws?.readyState===WebSocket.OPEN&&term)ws.send(JSON.stringify({type:'resize',cols:term.cols,rows:term.rows}))}
function connectTerminal(terminalState) {
  if (terminalState.ws && [WebSocket.OPEN, WebSocket.CONNECTING].includes(terminalState.ws.readyState)) return;
  clearTimeout(terminalState.reconnectTimer);
  const proto = location.protocol==='https:' ? 'wss:' : 'ws:', host = $('#'+terminalState.hostId);
  const gzip = typeof DecompressionStream === 'function';
  const path = '/terminal?cwd='+encodeURIComponent(currentTerminalCwd())+(gzip?'&encoding=gzip':'');
  const ws = new WebSocket(proto+'//'+location.host+endpoint(path));
  terminalState.ws = ws;
  ws.binaryType = 'arraybuffer';
  host.dataset.connected = 'false';
  ws.onopen = () => {
    host.dataset.connected = 'true';
    requestAnimationFrame(()=>{fitTerminal(terminalState);sendTerminalResize(terminalState);terminalState.term?.focus()});
  };
  // Decode in wire order, including the final exit notice and older agents'
  // uncompressed binary output.
  let pending = Promise.resolve();
  ws.onmessage = ({data}) => {
    pending = pending.then(async () => {
      let output = data;
      if (typeof data !== 'string') {
        output = new Uint8Array(data instanceof Blob ? await data.arrayBuffer() : data);
        if (gzip && output[0] === 31 && output[1] === 139) {
          const stream = new Blob([output]).stream().pipeThrough(new DecompressionStream('gzip'));
          output = new Uint8Array(await new Response(stream).arrayBuffer());
        }
      }
      if (terminalState.ws === ws) terminalState.term?.write(output);
    }).catch(()=>ws.close());
  };
  ws.onerror = () => ws.close();
  ws.onclose = () => pending.then(() => {
    if (terminalState.ws !== ws) return;
    host.dataset.connected = 'false';
    terminalState.ws = null;
    if (terminalIsVisible(terminalState)) terminalState.reconnectTimer=setTimeout(()=>connectTerminal(terminalState),1000);
  });
}
function initializeTerminal(terminalState){if(terminalState.term){connectTerminal(terminalState);requestAnimationFrame(()=>fitTerminal(terminalState));return}const dark=matchMedia('(prefers-color-scheme:dark)').matches,host=$(`#${terminalState.hostId}`),term=new Terminal({cursorBlink:!reducedMotion.matches,cursorStyle:'block',fontFamily:'ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Consolas, monospace',fontSize:12,lineHeight:1.2,scrollback:5000,theme:dark?{background:'#181818',foreground:'#f2f2f2',cursor:'#f2f2f2',selectionBackground:'#3b4a5a'}:{background:'#ffffff',foreground:'#0d0d0d',cursor:'#0d0d0d',selectionBackground:'#c8dcf4'}}),fit=new FitAddon;term.loadAddon(fit);term.open(host);terminalState.term=term;terminalState.fit=fit;term.onData(data=>{const ws=terminalState.ws;if(ws?.readyState===WebSocket.OPEN)ws.send(new TextEncoder().encode(data))});term.onResize(()=>sendTerminalResize(terminalState));terminalState.resizeObserver=new ResizeObserver(()=>requestAnimationFrame(()=>fitTerminal(terminalState)));terminalState.resizeObserver.observe(host);connectTerminal(terminalState);globalThis.__codexTerminals=terminalStates;if(terminalState===terminalStates.bottom)globalThis.__codexTerminal={term,fit,state:terminalState}}
function setBottomPanelView(kind='launcher'){const launcher=kind==='launcher',terminal=kind==='terminal',labels={browser:['Browser','globe','Open Browser from the right panel to keep it beside the chat.'],files:['Files','folderOpen','Choose or switch the local project folder available to this WebUI.']};$('#bottomPanelLauncher').hidden=!launcher;$('#terminalHost').hidden=!terminal;$('#bottomPanelUtility').hidden=launcher||terminal;$('#bottomPanelTab').textContent=launcher?'New tab':terminal?'Terminal':labels[kind]?.[0]||'New tab';if(launcher)return;bottomPanelLastView=kind;if(terminal){initializeTerminal(terminalStates.bottom);requestAnimationFrame(()=>{fitTerminal(terminalStates.bottom);terminalStates.bottom.term?.focus()});return}const[title,icon,description]=labels[kind];$('#bottomPanelIcon').innerHTML=codexIcon(icon);$('#bottomPanelUtilityTitle').textContent=title;$('#bottomPanelDescription').textContent=description;const action=$('#bottomPanelAction');action.hidden=kind!=='files';action.textContent='Choose project folder';action.onclick=kind==='files'?openFolderPicker:null}
function setBottomPanelOpen(open){const panel=$('#bottomPanel');panel.inert=!open;panel.hidden=!open;document.body.classList.toggle('bottom-panel-open',open);$('#toggleBottomPanel').setAttribute('aria-pressed',String(open));$('#toggleBottomPanel').setAttribute('aria-expanded',String(open));if(open)setBottomPanelView(bottomPanelLastView||'launcher')}
const wideSidebar = matchMedia('(min-width: 600px)');
const collapsedKey = 'webui-wide-sidebar-collapsed';
function setDockedSidebar(open) {
  document.body.classList.toggle('sidebar-collapsed',!open);
  $('#sidebar').hidden=!open;
  $('#toggleSidebar').setAttribute('aria-expanded',String(open));
  if(!open){
    setSidebarSearchOpen(false);
    setSidebarHelpOpen(false);
    toggleAccountMenu(false);
  }
  syncOverlayPanelMode();
}
// A narrow drawer closes on navigation. The docked column only collapses
// on request and retains its preference across folds and runtime reloads.
function installAdaptiveLayout(){
  const mobile=document.documentElement.classList.contains('mobile-device');
  if(mobile)installSidebarSwipe(setMobileSidebarOpen,wideSidebar);
  if(mobile&&window.codexMobileAdaptive){
    document.documentElement.classList.add('mobile-adaptive');
    installPanelResize(wideSidebar);
  }
  const sync=()=>{
    document.documentElement.classList.toggle('mobile-wide',mobile&&wideSidebar.matches);
    document.body.classList.remove('mobile-sidebar-open');
    setDockedSidebar(!wideSidebar.matches || sessionStorage.getItem(collapsedKey)!=='1');
    if(mobile&&!wideSidebar.matches)setMobileSidebarOpen(false);
  };
  wideSidebar.addEventListener('change',sync);
  sync();
  if(!mobile||!window.codexMobileAdaptive)return;
  let width=0;
  new ResizeObserver(([entry])=>{
    if(width===entry.contentRect.width)return;
    width=entry.contentRect.width;
    resizePrompt();
    scrollBottom();
  }).observe($('.conversation-shell'));
}
function setMobileSidebarOpen(open){
  if(wideSidebar.matches){
    if(open&&$('#sidebar').hidden)toggleDockedSidebar();
    return;
  }
  if(!document.documentElement.classList.contains('mobile-device'))return;
  const toggle=$('#toggleSidebar');
  document.body.classList.toggle('mobile-sidebar-open',open);
  toggle.setAttribute('aria-expanded',String(open));
  const panelOpen=document.body.matches('.side-panel-open,.summary-panel-open');
  setOverlayBackgroundInert(overlayPanelsEnabled()&&panelOpen);
  if(!open){
    if($('#sidebar').contains(document.activeElement)||$('#sidebarSearchPanel').contains(document.activeElement))toggle.focus();
    setSidebarSearchOpen(false);
    setSidebarHelpOpen(false);
    toggleAccountMenu(false);
  }
}
function toggleDockedSidebar(){
  const open=$('#sidebar').hidden;
  sessionStorage.setItem(collapsedKey,open?'0':'1');
  setDockedSidebar(open);
}
$('#toggleSidebar').onclick=()=>wideSidebar.matches ? toggleDockedSidebar() :
  setMobileSidebarOpen($('#toggleSidebar').getAttribute('aria-expanded')==='false');
$('#sidebarBackdrop').onclick=()=>setMobileSidebarOpen(false);
function setSidebarSearchOpen(open){const panel=$('#sidebarSearchPanel'),input=$('#threadSearch');panel.hidden=!open;$('#sidebarSearchButton').setAttribute('aria-expanded',String(open));if(open){setMobileSidebarOpen(true);requestAnimationFrame(()=>input.focus());return}if(input.value){input.value='';renderThreads()}}
function setSidebarHelpOpen(open){$('#sidebarHelpMenu').hidden=!open;$('#sidebarHelpButton').setAttribute('aria-expanded',String(open))}

$('#newTab').onclick=()=>setSidePanelView('launcher','New tab');$('#reviewTab').onclick=()=>openReviewPanel($('#reviewPanelContent').hidden ? null : state.activeReview);$('#utilityTab').onclick=()=>setSidePanelView($('#utilityTab').dataset.sidePanelTab,$('#utilityTab').textContent);$('#openSidePanelTab').onclick=()=>setSidePanelView('launcher','New tab');for(const action of document.querySelectorAll('[data-side-panel-action]'))action.onclick=()=>action.dataset.sidePanelAction==='review'?openReviewPanel():openUtilityPanel(action.dataset.sidePanelAction);$('#browserAddressForm').onsubmit=event=>{event.preventDefault();navigateBrowser($('#browserUrl').value)};$('#browserBack').onclick=()=>moveBrowserHistory(-1);$('#browserForward').onclick=()=>moveBrowserHistory(1);$('#browserRefresh').onclick=()=>browserState.index>=0&&navigateBrowser(browserState.history[browserState.index],{push:false});$('#bottomPanelTab').onclick=()=>setBottomPanelView();for(const action of document.querySelectorAll('[data-bottom-panel-action]'))action.onclick=()=>setBottomPanelView(action.dataset.bottomPanelAction);$('#reviewMode').onclick=()=>{reviewPreferences.mode=reviewPreferences.mode==='unified'?'split':'unified';saveReviewPreferences();renderChanges()};$('#reviewWrap').onclick=()=>{reviewPreferences.wrap=!reviewPreferences.wrap;saveReviewPreferences();renderChanges()};$('#reviewExpand').onclick=()=>{reviewPreferences.expanded=!reviewPreferences.expanded;saveReviewPreferences();renderChanges()};$('#reviewPatch').onclick=applyActiveReviewPatch;$('#composer').addEventListener('submit',submitPrompt);$('#prompt').addEventListener('input',handlePromptInput);$('#prompt').addEventListener('compositionend',updateComposerAutocomplete);$('#prompt').addEventListener('keydown',handlePromptKeydown);$('#threadSearch').addEventListener('input',renderThreads);$('#modelButton').addEventListener('click',toggleModelMenu);$('#modeButton').onclick=togglePermissionMenu;$('#confirmFullAccess').onclick=()=>{const action=pendingFullAccessAction;$('#fullAccessDialog').close();if(action==='enable')setPermissionVisibility('fullAccess',true);else setPermissionMode('full-access');pendingFullAccessAction='select'};$('#fullAccessDialog').addEventListener('close',()=>{pendingFullAccessAction='select';syncPermissionSettings()});$('#newTask').onclick=startNewTask;$('#projectButton').onclick=openFolderPicker;$('#composerProjectButton').onclick=openFolderPicker;$('#projectlessOption').onclick=useProjectless;$('#accountButton').onclick=e=>{e.stopPropagation();if(state.account?.type==='chatgpt')toggleAccountMenu();else openSettings('general')};$('#folderGo').onclick=()=>loadFolders($('#folderPathInput').value);$('#folderPathInput').onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();loadFolders(e.currentTarget.value)}};$('#folderUp').onclick=()=>folderBrowse.parent&&loadFolders(folderBrowse.parent);$('#folderConfirm').onclick=useSelectedFolder;$('#toggleSummaryPanel').onclick=()=>setSummaryPanelOpen($('#summaryPanel').hidden);$('#closeImageViewer').onclick=closeImageViewer;$('#imageViewerImage').onload=()=>{$('#imageViewerImage').hidden=false;$('#imageViewerError').hidden=true};$('#imageViewerImage').onerror=()=>{$('#imageViewerImage').hidden=true;$('#imageViewerError').hidden=false};$('#imageViewer').addEventListener('click',event=>{if(event.target===event.currentTarget)closeImageViewer()});$('#imageViewer').addEventListener('close',()=>{const image=$('#imageViewerImage');image.removeAttribute('src');if(imageViewerReturnFocus?.isConnected)imageViewerReturnFocus.focus();imageViewerReturnFocus=null});
$('#productModeButton').onclick=()=>toast('Codex mode');$('#sidebarSearchButton').onclick=event=>{event.stopPropagation();setSidebarSearchOpen($('#sidebarSearchPanel').hidden)};$('#sidebarSearchClose').onclick=()=>setSidebarSearchOpen(false);$('#sidebarHelpButton').onclick=event=>{event.stopPropagation();setSidebarHelpOpen($('#sidebarHelpMenu').hidden)};$('#sidebarHelpSettings').onclick=()=>{setSidebarHelpOpen(false);openSettings('general-settings')};$('#sidebarHelpShortcuts').onclick=()=>{setSidebarHelpOpen(false);openSettings('keyboard-shortcuts')};$('#accountSettings').onclick=()=>openSettings('general-settings');$('#accountProfile').onclick=()=>openSettings('profile');$('#accountUsage').onclick=()=>openSettings('profile');$('#accountShortcuts').onclick=()=>openSettings('keyboard-shortcuts');for(const button of document.querySelectorAll('[data-settings-page]'))button.onclick=()=>{
  const dialog=$('#settingsDialog'),mobile=matchMedia('(max-width:480px)').matches;
  if(mobile)dialog.dataset.mobilePage='true';
  setSettingsPage(button.dataset.settingsPage);
  if(mobile)dialog.querySelector('[data-settings-content]:not([hidden]) .settings-mobile-back')?.focus({preventScroll:true});
};$('#settingsAutoReviewToggle').onchange=event=>setPermissionVisibility('autoReview',event.currentTarget.checked);$('#settingsTaskNotifyToggle').onchange=event=>setTaskNotifyEnabled(event.currentTarget.checked);$('#settingsFullAccessToggle').onchange=event=>{if(!event.currentTarget.checked){setPermissionVisibility('fullAccess',false);return}event.currentTarget.checked=false;pendingFullAccessAction='enable';const dialog=$('#fullAccessDialog');if(!dialog.open)dialog.showModal()};$('#accountLogout').onclick=async()=>{if(!confirm('Log out?'))return;try{await rpc('account/logout');previews.clear();toggleAccountMenu(false);await loadAccount(true)}catch(error){toast(error.message)}};$('#settingsDialog').addEventListener('cancel',event=>{event.preventDefault();closeSettings()});
$('#languageSelect').value=i18n.preference;
$('#languageSelect').onchange=event=>i18n.setPreference(event.currentTarget.value);
function refreshLocalizedRuntime(){
  refreshMessageTimes();
  refreshWorkingIndicator(state.turns.get(activeTurnId()));
  for(const group of document.querySelectorAll('.activity-group:not(.single)'))updateActivitySummary(group);
  $('#languageSelect').value=i18n.preference;
  if(!state.active)$('#threadTitle').textContent=t('New task');
  if(!folderBrowse.selected)$('#folderSelection').textContent=t('No folder selected');
  if(state.account)renderAccount(state.account);else for(const id of ['accountName','accountMenuName','settingsAccountName'])$(`#${id}`).textContent=t('Settings');
  syncPermissionControl();syncModelLabel();refreshComposerPlaceholder();renderContextUsage();renderChanges();
  syncComposerSubmitState();
  if(!$('#modelMenu').hidden)renderModelMenuMain();
  if($('#settingsDialog').open){const current=document.querySelector('[data-settings-page].active')?.dataset.settingsPage||settingsRoutePage()||'general-settings';setSettingsPage(current,{updateRoute:false});filterSettingsNavigation($('#settingsSearch').value)}
}
i18n.subscribe(refreshLocalizedRuntime);
i18n.subscribe(renderAccountUsage);
i18n.subscribe(schedules.refresh);
// A resumed WKWebView can keep stale tiles for nested scrolling elements.
// Recompose the existing conversation for one paint without moving it or
// replacing DOM nodes, which would also lose selection and history anchors.
let foregroundFrame;
function resumeConversation() {
  if(!document.hidden){modelPrefs.resume();scheduleWatch()}
  refreshMessageTimes();
  if (document.hidden || !state.active || foregroundFrame) return;
  if (state.connected) scheduleActiveThreadSync(0);
  if (!window.webkit?.messageHandlers?.mobile) return;
  const root = $('#conversation');
  foregroundFrame = requestAnimationFrame(()=>{
    root.classList.add('repainting');
    foregroundFrame = requestAnimationFrame(()=>{
      root.classList.remove('repainting');
      foregroundFrame = null;
    });
  });
}
document.addEventListener('visibilitychange',()=>{
  updateWeeklyCountdown();
  scheduleWatch();
  if(document.visibilityState==='visible'){
    scheduleAccountUsageRefresh();
    resumeConversation();
  }else clearTimeout(accountUsageRefreshTimer);
});
window.addEventListener('pageshow',event=>{if(event.persisted)resumeConversation()});
refreshLocalizedRuntime();
$('#toggleSidePanel').onclick=()=>setSidePanelOpen($('#sidePanel').hidden);$('#toggleBottomPanel').onclick=()=>setBottomPanelOpen($('#bottomPanel').hidden);$('#closeBottomPanel').onclick=()=>setBottomPanelOpen(false);$('#closeSidePanel').onclick=()=>setSidePanelOpen(false);$('#closeSummaryPanel').onclick=()=>setSummaryPanelOpen(false);document.addEventListener('click',event=>{
  const target=event.target instanceof Element?event.target:null;
  const image=target?.closest('[data-image-src]');
  if(image){
    event.preventDefault();
    openImageViewer(image.dataset.imageSrc||image.querySelector('img')?.src,image.dataset.imageTitle||image.querySelector('img')?.alt||'Image',image.dataset.imagePath||'');
    return;
  }
  const citation=target?.closest('a[data-file-reference]');
  const preview=target?.closest('a[data-file-preview]');
  if(preview){
    event.preventDefault();
    void openFilePreview(preview);
  }
  if(citation){
    event.preventDefault();
    dispatchEvent(new CustomEvent('codex-webui:file-reference',{detail:{
      path:citation.dataset.fileReference,
      lineStart:Number(citation.dataset.fileLineStart)||null,
      lineEnd:Number(citation.dataset.fileLineEnd)||null,
    }}));
  }
});
document.addEventListener('click',e=>{const path=e.composedPath();if(!path.includes($('#modelPicker')))closeModelMenu();if(!path.includes($('#permissionPicker')))closePermissionMenu();if(!path.includes($('#accountMenu'))&&!path.includes($('#accountButton')))toggleAccountMenu(false);if(!path.includes($('#sidebarSearchPanel'))&&!path.includes($('#sidebarSearchButton')))setSidebarSearchOpen(false);if(!path.includes($('#sidebarHelpMenu'))&&!path.includes($('#sidebarHelpButton')))setSidebarHelpOpen(false)});document.addEventListener('visibilitychange',()=>{if(document.hidden){scheduleThreadListRefresh();scheduleActiveThreadSync();return}scheduleThreadListRefresh(0);scheduleActiveThreadSync(0)});addEventListener('keydown',e=>{if($('#deleteThreadDialog').open||$('#filePreview').open||e.target instanceof Element&&e.target.closest('.terminal-host'))return;if(e.key==='Escape'){if($('#imageViewer').open){e.preventDefault();closeImageViewer();return}if($('#folderDialog').open||$('#fullAccessDialog').open)return;if(e.defaultPrevented)return;if(!$('#sidebarSearchPanel').hidden){e.preventDefault();setSidebarSearchOpen(false);return}if(!$('#sidebarHelpMenu').hidden){e.preventDefault();setSidebarHelpOpen(false);return}if($('#settingsDialog').open){e.preventDefault();closeSettings();return}if(document.body.classList.contains('mobile-sidebar-open')){e.preventDefault();setMobileSidebarOpen(false);return}closeModelMenu();closePermissionMenu();toggleAccountMenu(false);if(document.body.classList.contains('side-panel-open'))setSidePanelOpen(false);else if(document.body.classList.contains('summary-panel-open'))setSummaryPanelOpen(false)}if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();startNewTask()}if((e.metaKey||e.ctrlKey)&&e.key==='j'){e.preventDefault();$('#toggleBottomPanel').click()}});addEventListener('resize',()=>{syncOverlayPanelMode();for(const terminalState of Object.values(terminalStates))requestAnimationFrame(()=>fitTerminal(terminalState))});
globalThis.__codexWebuiDebug={notify:onNotification,request:onServerRequest,state,browserState,navigateBrowser,renderChanges,renderAccount,renderHeader,refreshComposerPlaceholder,setProjectless,openImageViewer,openThread,loadInitial,startNewTask,openSettings,closeSettings,settingsRoutePage,selectedPermission,permissionThreadPolicy,permissionTurnPolicy,setPermissionMode,setPermissionProfiles,setPermissionVisibility,renderPermissionMenu,filterAppModels,renderModels,syncTurnSnapshot,recordTurnReview,scrollOpenedThreadToBottom};
function boot(){
  installRuntimeMenu($('#productModeButton'),$('#runtimeMenu'),opening=>{
    showDestination(opening);
    $('.composer-dock').inert=true;
    return Promise.all([drafts.flush(),modelPrefs.flush()]);
  });
  installAdaptiveLayout();
  syncOverlayPanelMode();
  setStatus('connecting','Connecting to Codex');
  const savedProject=preferences.getItem('codex-webui-project');
  const config=JSON.parse(decodeURIComponent(document.querySelector('meta[name="webui-config"]').content));
  state.config=config;
  recentChats=installRecentChats({state,t,titleOf,formatAge,openThread,
    showProject:()=>{renderThreads();syncSidebarSelection(true)}});
  if(config.remoteError)toast(config.remoteError,10000);
  if(!preferences.getItem('codex-webui-permission-mode') && config.defaults?.permissionMode==='full-access' && state.permissionVisibility.fullAccess){
    state.permissionMode='full-access';
  }
  syncPermissionControl();
  const bridge=globalThis.__webuiBridge;
  delete globalThis.__webuiBridge;
  if(config.projectless||savedProject==='~')setProjectless();
  else setWorkspace(savedProject||config.defaultCwd||'.');
  openNewDraft();
  refreshComposerPlaceholder();
  const initialSettingsPage=settingsRoutePage();
  if(initialSettingsPage)showSettings(initialSettingsPage,{updateRoute:false});
  if(history.state?.target===runtime && history.state.recentThread)showDestination(history.state);
  connect(bridge);
}
if(runtime)restoreRuntime().then(reloading=>{if(!reloading)boot()});
else boot();
