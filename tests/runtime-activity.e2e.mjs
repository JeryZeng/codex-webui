import { parseRollout } from '../live-session-service.js';
import { chromium } from 'playwright';
import { launchOptions } from './browser-runtime.mjs';

const base=process.env.CODEX_WEBUI_TEST_URL||'http://127.0.0.1:8899';
const browser=await chromium.launch(launchOptions());
const page=await browser.newPage({viewport:{width:1180,height:820},colorScheme:'dark'});
const errors=[];
page.on('pageerror',error=>errors.push(error.message));
await page.goto(base,{waitUntil:'networkidle'});
await page.waitForFunction(()=>globalThis.__codexWebuiDebug?.notify);

await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug;
  api.state.active={id:'runtime-thread',name:'Runtime thread',cwd:api.state.config.defaultCwd,turns:[]};
  api.notify('item/started',{turnId:'runtime-turn',item:{id:'runtime-command',type:'commandExecution',command:'bun test'}});
  api.notify('item/commandExecution/outputDelta',{turnId:'runtime-turn',itemId:'runtime-command',delta:'starting tests\n'});
  api.notify('item/started',{turnId:'runtime-turn',item:{id:'runtime-interactive',type:'commandExecution',command:'',commandActions:[]}});
  api.notify('item/commandExecution/terminalInteraction',{turnId:'runtime-turn',itemId:'runtime-interactive',processId:'pty-1',stdin:'echo interactive\r'});
  api.notify('item/fileChange/patchUpdated',{turnId:'runtime-turn',itemId:'runtime-file',changes:[{path:'/tmp/runtime.ts',kind:'update',diff:'@@ -1 +1 @@\n-old\n+new'}]});
});

await page.waitForFunction(()=>document.querySelector('[data-item-id="runtime-command"] .activity-name')?.textContent.includes('Running command'));
await page.click('[data-turn-id="runtime-turn"] .activity-summary');
await page.click('[data-item-id="runtime-command"]');
await page.click('[data-item-id="runtime-interactive"]');
await page.click('[data-item-id="runtime-file"]');
await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug;
  const opening={id:'opening',type:'userMessage',content:[{type:'text',text:'Start'}]};
  const steer={id:'out-of-order',type:'userMessage',content:[{type:'text',text:'Change direction'}]};
  const before={id:'before',type:'agentMessage',phase:'commentary',text:'Before'};
  const after={...before,id:'after',text:'After'};
  const final={...after,id:'final',phase:'final_answer',text:'Done'};
  const sync=items=>api.syncTurnSnapshot({id:'late-turn',status:'completed',itemsView:'full',items});
  sync([opening,before,after,final]);
  const stream=document.querySelector('[data-turn-id="late-turn"] .turn-event-stream');
  const original=stream.lastElementChild;
  const toggle=stream.closest('[data-turn-id]').querySelector('[data-worked-for-divider]');
  if(toggle.hidden || original.getClientRects().length)throw new Error('Commentary-only work should collapse on completion');
  toggle.click();
  const history=new MutationObserver(()=>{});
  history.observe(document.querySelector('[data-turn-id="runtime-turn"]'),{childList:true,subtree:true});
  sync([opening,before,steer,after,final]);
  if([...stream.children].map(el=>el.textContent.trim()).join('|')!=='Before|Change direction|After'||stream.lastElementChild!==original)
    throw new Error('A late message should keep its position between existing commentary');
  if(!original.getClientRects().length||toggle.getAttribute('aria-expanded')!=='true')
    throw new Error('Polling must not close an expanded process');
  toggle.click();
  if(original.getClientRects().length || !stream.querySelector('.user-turn').getClientRects().length)
    throw new Error('A collapsed process should keep user follow-ups visible');
  const updates=new MutationObserver(()=>{});
  updates.observe(stream,{childList:true});
  sync([opening,before,steer,after,final]);
  if(updates.takeRecords().length||history.takeRecords().length)throw new Error('Ordered messages and unrelated turns should stay in place');
  sync([opening,after,steer,before,final]);
  if(stream.firstElementChild!==original||stream.lastElementChild.textContent.trim()!=='Before')
    throw new Error('An updated snapshot should also reorder existing messages');
  const read=(id,file)=>({id,type:'commandExecution',command:'cat '+file,status:'completed'});
  const reads=[read('ra','a.js'),read('rb','b.js'),read('rc','a.js'),read('rd','c.js')];
  const snapshot=items=>api.syncTurnSnapshot({id:'explore',status:'completed',items});
  snapshot(reads);
  const explore=document.querySelector('[data-turn-id="explore"] .turn-event-stream');
  const visibleDetails=()=>[...explore.querySelectorAll('.activity-item:not([hidden]) .activity-detail')].map(x=>x.textContent);
  if(visibleDetails().join('|')!=='a.js, b.js, c.js'||explore.querySelectorAll('.activity-group').length!==1)
    throw new Error('Consecutive reads should appear as a single deduplicated line');
  snapshot([reads[0],reads[1],{...before,id:'separate'},reads[2],reads[3]]);
  if(visibleDetails().join('|')!=='a.js, b.js|a.js, c.js'||explore.querySelectorAll('.activity-group').length!==2)
    throw new Error('A late commentary should split the compact list');
  snapshot([reads[0],reads[1],{...before,id:'separate'},reads[2],{...reads[3],status:'failed',exitCode:1}]);
  if(!explore.querySelector('[data-item-id="rd"].error:not([hidden])')||!explore.lastElementChild.querySelector('.activity-summary-failed').textContent.includes('1 failed'))
    throw new Error('Failed commands must stay identifiable in a collapsed group');
  if(!explore.closest('[data-turn-id]').querySelector('[data-worked-for-divider]').hidden)
    throw new Error('Without a final answer the process must remain visible');
  const cmd=id=>({id,type:'commandExecution',command:id,status:'completed',aggregatedOutput:id,exitCode:0});
  const continued={id:'continued',status:'inProgress'};
  const early={...final,id:'early',text:'More work follows'};
  const later={...before,id:'later',text:'Still working'};
  const first=cmd('initial-cmd'), next=cmd('following-cmd');
  api.syncTurnSnapshot({...continued,items:[first,early]});
  const timeline=document.querySelector('[data-turn-id="continued"]');
  const checkOrder=()=>{
    const steps=[...timeline.querySelector('.turn-event-stream').children].map(node=>
      node.querySelector('[data-item-id]')?.dataset.itemId || node.textContent.trim());
    if(steps.join('|')!=='initial-cmd|More work follows|following-cmd|Still working')
      throw new Error('Early final_answer pinned after newer activity: '+steps);
  };
  for(const item of [next,later])api.notify('item/completed',{turnId:continued.id,item});
  checkOrder();
  const progress=[first,early,next,later];
  api.syncTurnSnapshot({...continued,items:progress});
  checkOrder();
  api.notify('turn/completed',{turn:{...continued,status:'completed',items:[...progress,{...final,id:'last'}]}});
  checkOrder();
  if(timeline.querySelectorAll('.turn-final-slot .message-text').length!==1 || timeline.querySelector('.turn-final-slot .message-text')?.dataset.raw!=='Done')throw new Error('More than one final answer');
  const many=Array.from({length:30},(_,i)=>cmd('lazy'+i));
  api.syncTurnSnapshot({id:'deferred',status:'completed',items:[...many,{...final,id:'lazy-answer'}]});
  const deferred=document.querySelector('[data-turn-id="deferred"]');
  deferred.querySelector('[data-worked-for-divider]').click();
  deferred.querySelector('.activity-summary').click();
  const last=deferred.querySelector('[data-item-id="lazy29"]');
  last.click();
  if(last.nextElementSibling.querySelector('pre')?.textContent!=='lazy29')throw new Error('Missing deferred output');
  const live = (method,item) => api.notify('item/'+method,{turnId:'live-group',item});
  const empty = id => ({id,type:'reasoning',summary:[],content:[]});
  for (let n=0; n<10; n++) {
    live('started',empty('empty'+n));
    live('completed',empty('empty'+n));
    live('started',cmd('live'+n));
    if (n!==9) live('completed',cmd('live'+n));
  }
  const liveStream = document.querySelector('[data-turn-id="live-group"] .turn-event-stream');
  const summary = liveStream.querySelector('.activity-summary');
  // A textContent assertion alone misses WebKit clipping the final digits.
  function checkCount(button, expected) {
    const count = button.querySelector('.activity-summary-count');
    const arrow = button.querySelector('.activity-chevron');
    button.style.maxWidth = '145px';
    const bounds = count.getBoundingClientRect();
    if (count.textContent.trim() !== expected || !bounds.width || count.scrollWidth > count.clientWidth ||
        bounds.left < arrow.getBoundingClientRect().right || bounds.right > button.getBoundingClientRect().right)
      throw new Error('Activity count is missing or clipped: ' + expected);
    button.style.removeProperty('max-width');
  }
  checkCount(summary, '10 tool calls');
  checkCount(explore.lastElementChild.querySelector('.activity-summary'), '2 tool calls');
  if(liveStream.children.length!==1 || !summary.textContent.includes('Running command live9') || summary.getAttribute('aria-expanded')!=='false')
    throw new Error('Empty reasoning separated live commands or opened all their rows');
  live('completed',cmd('live9'));
  // Live starts can arrive without matching completions, even when a
  // later snapshot already lists the same work under different IDs.
  for (let n=0; n<8; n++) live('started',empty('orphan'+n));
  if(liveStream.children.length!==1 || liveStream.querySelector('[data-item-id^="orphan"]'))
    throw new Error('Empty reasoning starts piled up in the conversation');
  live('started',empty('late'));
  live('completed',cmd('live10'));
  live('completed',empty('late'));
  if(liveStream.children.length!==1 || !summary.textContent.includes('Ran live10'))
    throw new Error('A late empty reasoning completion stranded separate command groups');
  checkCount(summary, '11 tool calls');
  live('completed',{...cmd('live10'),command:'echo <test> '+ 'x'.repeat(500)+'\nsecond line'});
  const preview=summary.querySelector('.activity-summary-copy');
  summary.style.maxWidth='280px';
  if(!preview.textContent.startsWith('Ran echo <test> ') || preview.children.length || preview.textContent.includes('second line') ||
      preview.scrollWidth<=preview.clientWidth || getComputedStyle(preview).textOverflow!=='ellipsis' || summary.scrollWidth>summary.clientWidth)
    throw new Error('Long command preview must truncate safely in a single line');
  summary.click();
  if(liveStream.querySelectorAll('.command-activity').length!==11 || liveStream.querySelector('[data-item-id="live10"] + .activity-output pre').textContent!=='live10')
    throw new Error('Joining command groups lost the paired output');
  live('completed',{...before,id:'tool-break'});
  live('completed',{id:'tool1',type:'mcpToolCall',tool:'fetch'});
  live('started',empty('tool-gap'));
  live('completed',empty('tool-gap'));
  live('completed',{id:'tool2',type:'dynamicToolCall',tool:'read'});
  if(liveStream.children.length!==3 || !liveStream.lastElementChild.querySelector('.activity-summary').textContent.includes('Called read'))
    throw new Error('Tool calls should share a group after a commentary boundary');
  checkCount(liveStream.lastElementChild.querySelector('.activity-summary'), '2 tool calls');
  const commands=items=>api.syncTurnSnapshot({id:'commands',status:'completed',items:items.map(cmd)});
  commands(['second','first']);
  commands(['first','second']);
  const commandGroup=document.querySelector('[data-turn-id="commands"] .activity-summary');
  if(commandGroup.getAttribute('aria-expanded')==='false')commandGroup.click();
  const rows=document.querySelectorAll('[data-turn-id="commands"] .activity-item');
  if(document.querySelector('[data-turn-id="commands"] .activity-summary-copy').textContent!=='Ran second')
    throw new Error('Preview did not follow reordered history');
  if([...rows].map(row=>row.dataset.itemId).join('|')!=='first|second'||rows[0].nextElementSibling.querySelector('pre')?.textContent!=='first')
    throw new Error('Reordered commands should keep their output');
});
const handoffEvents=[
  {type:'task_started',turn_id:'handoff'},
  {type:'user_message',message:'Start'},
  {type:'user_message',message:'Continue'},
  ...['first-steer','second-steer'].map(id=>({
    type:'item_completed',turn_id:'handoff',
    item:{type:'UserMessage',id,content:[{type:'text',text:'Continue'}]},
  })),
];
const snapshots=[3,4,5].map(count=>parseRollout(handoffEvents.slice(0,count)
  .map(payload=>JSON.stringify({type:'event_msg',payload})).join('\n')).turn);
await page.evaluate(([legacy,completed,repeated])=>{
  const api=globalThis.__codexWebuiDebug;
  api.syncTurnSnapshot(legacy);
  const oldId=legacy.items[0].id,original=api.state.items.get(oldId);
  const bubbles=()=>document.querySelectorAll('[data-user-turn-id="handoff"]');
  api.syncTurnSnapshot(completed);
  if(!original||api.state.items.has(oldId)||api.state.items.get('first-steer')!==original||bubbles().length!==1)
    throw new Error('Completing a legacy steer should reuse its bubble and retire the temporary ID');
  api.syncTurnSnapshot(repeated);
  api.syncTurnSnapshot(repeated);
  if(bubbles().length!==2||bubbles()[0]!==original||bubbles()[1]!==api.state.items.get('second-steer')||
     !original.parentElement.matches('.turn-event-stream'))
    throw new Error('Distinct steers with identical text should stay in the stream once each');
  const turnId='handoff-race',legacyId='host-user-handoff-race-2';
  const item={...legacy.items[0],id:'race-steer'};
  api.syncTurnSnapshot({...legacy,id:turnId,items:[{...item,id:legacyId}]});
  const pending=api.state.items.get(legacyId);
  api.notify('item/completed',{turnId,item});
  api.syncTurnSnapshot({...completed,id:turnId,items:[{...item,legacyId}]});
  if(api.state.items.get(item.id)!==pending||document.querySelectorAll('[data-user-turn-id="handoff-race"]').length!==1)
    throw new Error('An intervening completion notification should not leave a duplicate bubble');
},snapshots);
const running=await page.evaluate(()=>({
  commandLabel:document.querySelector('[data-item-id="runtime-command"] .activity-name')?.textContent.trim(),
  commandOutput:document.querySelector('[data-item-id="runtime-command"] + .activity-output pre')?.textContent,
  interactiveCommand:document.querySelector('[data-item-id="runtime-interactive"] + .activity-output .command-shell-command code')?.textContent,
  fileLabel:document.querySelector('[data-item-id="runtime-file"] .activity-label')?.textContent.trim(),
  filePath:document.querySelector('[data-item-id="runtime-file"] + .activity-output .file-change-output-head span:nth-of-type(2)')?.textContent.trim(),
  fileDiff:document.querySelector('[data-item-id="runtime-file"] + .activity-output')?.textContent,
  fileExpanded:document.querySelector('[data-item-id="runtime-file"]')?.getAttribute('aria-expanded'),
}));

await page.evaluate(()=>globalThis.__codexWebuiDebug.notify('item/completed',{turnId:'runtime-turn',item:{id:'runtime-file',type:'fileChange',status:'completed',changes:[{path:'/tmp/runtime.ts',kind:'update',diff:'@@ -1 +1 @@\n-old\n+new'}]}}));
await page.waitForFunction(()=>document.querySelector('[data-item-id="runtime-file"] .activity-label')?.textContent.includes('Edited'));
const completedLabel=await page.locator('[data-item-id="runtime-file"] .activity-label').textContent();

await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug;
  api.syncTurnSnapshot({id:'synced-turn',status:'inProgress',itemsView:'full',items:[
    {id:'synced-command',type:'commandExecution',status:'inProgress',command:'bun run build',aggregatedOutput:'building\n'},
    {id:'synced-file',type:'fileChange',status:'completed',changes:[{path:'/tmp/host-live.ts',kind:{type:'update'},diff:'@@ -1 +1 @@\n-export const live = false;\n+export const live = true;'}]},
  ]});
});
const pending=page.locator('[data-turn-id="synced-turn"] .activity-summary');
if(await pending.locator('.activity-summary-copy').textContent()!=='Running command bun run build')
  throw new Error('A pending command should take priority over a later finished file change');
await pending.click();
await page.click('[data-item-id="synced-command"]');
await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug;
  api.syncTurnSnapshot({id:'synced-turn',status:'inProgress',itemsView:'full',items:[
    {id:'synced-command',type:'commandExecution',status:'inProgress',command:'bun run build',aggregatedOutput:'building\nbundled\n'},
    {id:'synced-user',type:'userMessage',content:[{type:'text',text:'Steer this task from the CLI.'}]},
    {id:'synced-file',type:'fileChange',status:'completed',changes:[{path:'/tmp/host-live.ts',kind:{type:'update'},diff:'@@ -1 +1 @@\n-export const live = false;\n+export const live = true;'}]},
  ]});
});
await page.click('[data-item-id="synced-file"]');
const steeringOrder=await page.locator('[data-turn-id="synced-turn"] .turn-event-stream').evaluate(stream=>
  [...stream.children].map(node=>node.querySelector('.user-message')?.textContent||
    node.querySelector('[data-item-id]')?.dataset.itemId));
if(steeringOrder.join('|')!=='synced-command|Steer this task from the CLI.|synced-file'){
  throw new Error(`Steering should appear between the surrounding activity: ${steeringOrder.join('|')}`);
}
await page.setViewportSize({width:390,height:844});
await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug;
  const user=id=>({id,type:'userMessage',content:[{type:'text',text:id}]});
  const turn={id:'message-times',status:'completed',startedAt:new Date(2023,2,4,5,6).getTime()/1000,items:[
    user('old-prompt'),{...user('later-steer'),startedAtMs:new Date(2023,2,4,5,22).getTime()},user('unknown-time')
  ]};
  api.syncTurnSnapshot(turn);
  api.syncTurnSnapshot(turn);
  const times=[...document.querySelectorAll('[data-user-turn-id="message-times"] time')];
  if(times.map(node=>node.textContent).join('|')!=='2023-03-04 05:06|2023-03-04 05:22')
    throw new Error('Opening and steering messages should have distinct timestamps without fabricating missing times');
  for(const time of times){
    const bubble=time.closest('.user-turn').querySelector('.user-message').getBoundingClientRect();
    const meta=time.closest('.user-message-meta'), row=meta.getBoundingClientRect(), rect=time.getBoundingClientRect();
    const actions=meta.querySelector('.message-actions').getBoundingClientRect();
    if(!rect.width || rect.top < bubble.bottom || rect.right > actions.left || Math.abs(row.right-bubble.right)>5)
      throw new Error('Time and actions should share a right-aligned row below the bubble without overlap');
  }
});
await page.evaluate(()=>globalThis.__codexWebuiDebug.notify('item/completed',{
  turnId:'synced-turn',
  item:{id:'short-steer',type:'userMessage',content:[{type:'text',text:'测试'}]},
}));
const shortSteer=await page.getByText('测试',{exact:true}).evaluate(message=>{
  const stream=message.closest('.turn-event-stream');
  const range=document.createRange();
  range.selectNodeContents(message);
  return {
    lines:range.getClientRects().length,
    rightGap:Math.abs(stream.getBoundingClientRect().right-message.getBoundingClientRect().right),
  };
});
if(shortSteer.lines!==1||shortSteer.rightGap>1){
  throw new Error(`Short steering messages should stay on one line and align right: ${JSON.stringify(shortSteer)}`);
}
await page.setViewportSize({width:1180,height:820});
const syncing=await page.evaluate(()=>({
  output:document.querySelector('[data-item-id="synced-command"] + .activity-output pre')?.textContent,
  expanded:document.querySelector('[data-item-id="synced-command"]')?.getAttribute('aria-expanded'),
  stopping:document.querySelector('#sendButton')?.classList.contains('stop'),
  turnId:document.querySelector('#sendButton')?.dataset.turnId,
  steering:[...document.querySelectorAll('.user-message')].some(node=>node.textContent==='Steer this task from the CLI.'),
  liveFile:document.querySelector('[data-item-id="synced-file"] + .activity-output')?.textContent,
  addedLine:document.querySelector('[data-item-id="synced-file"] + .activity-output .review-line.add')?.textContent,
  deletedLine:document.querySelector('[data-item-id="synced-file"] + .activity-output .review-line.delete')?.textContent,
  addedBackground:getComputedStyle(document.querySelector('[data-item-id="synced-file"] + .activity-output .review-line.add')).backgroundColor,
  deletedBackground:getComputedStyle(document.querySelector('[data-item-id="synced-file"] + .activity-output .review-line.delete')).backgroundColor,
}));
await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug;
  api.syncTurnSnapshot({id:'synced-turn',status:'completed',itemsView:'full',items:[{id:'synced-command',type:'commandExecution',status:'completed',command:'bun run build',aggregatedOutput:'building\nbundled\n',exitCode:0}]});
});
await page.click('#toggleSidePanel');
await page.click('#reviewTab');
const recovered=await page.evaluate(()=>({
  stopped:!document.querySelector('#sendButton')?.classList.contains('stop'),
  reviewPath:document.querySelector('.review-file-name')?.textContent,
  reviewText:document.querySelector('#changeList')?.textContent,
  reviewSource:globalThis.__codexWebuiDebug.state.activeReview?.source,
}));
await page.evaluate(()=>{
  const root=document.querySelector('#conversation'),filler=document.createElement('div');
  filler.style.height='2400px';
  filler.dataset.openThreadScrollFixture='';
  root.append(filler);
  root.scrollTop=0;
  globalThis.__codexWebuiDebug.scrollOpenedThreadToBottom();
});
await page.waitForFunction(()=>{const root=document.querySelector('#conversation');return root.scrollHeight-root.scrollTop-root.clientHeight<2});
const openedThreadScrollGap=await page.evaluate(()=>{const root=document.querySelector('#conversation');return root.scrollHeight-root.scrollTop-root.clientHeight});

await page.evaluate(()=>{
  const api=globalThis.__codexWebuiDebug,turnId='working-progress';
  const title=()=>document.querySelector('.turn-working .working-title')?.textContent;
  const delta=text=>api.notify('item/reasoning/summaryTextDelta',{turnId,itemId:'heading',summaryIndex:0,delta:text});
  api.notify('turn/started',{turn:{id:turnId,startedAtMs:Date.now()-275000}});
  if(title()!=='Working'||document.querySelector('.turn-working time')?.textContent!=='4m 35s')
    throw new Error('The working clock should use the original start time');
  api.notify('item/started',{turnId,item:{id:'check',type:'commandExecution',command:'bun test'}});
  if(!title().includes('bun test'))throw new Error('Missing tool fallback');
  api.notify('turn/plan/updated',{turnId,plan:[{step:'Run checks',status:'inProgress'}]});
  delta('**Checking');
  if(title()!=='Run checks')throw new Error('Incomplete heading displaced the active plan');
  delta(' changes**\n\nDetails');
  api.notify('item/completed',{turnId,item:{id:'heading',type:'reasoning',summary:[]}});
  api.notify('item/completed',{turnId,item:{id:'blank',type:'reasoning',summary:[]}});
  api.notify('item/started',{turnId,item:{id:'more',type:'commandExecution',command:'bun run check'}});
  if(title()!=='Checking changes')throw new Error('The last public heading should survive tools and empty items');
  const item={type:'contextCompaction',id:'compact-1'};
  api.notify('item/started',{turnId,item});
  if(title()!=='Compacting context…')throw new Error('Context compaction must take priority over tool and reasoning labels');
  api.syncTurnSnapshot({id:turnId,status:'inProgress',items:[item]});
  if(title()!=='Compacting context…')throw new Error('An incomplete snapshot cleared an active compaction');
  api.notify('item/completed',{turnId,item});
  api.notify('thread/compacted',{turnId});
  api.syncTurnSnapshot({id:turnId,status:'inProgress',items:[{...item,startedAtMs:1,completedAtMs:5}]});
  const rows=document.querySelectorAll('.context-compaction');
  if(title()!=='Checking changes'||rows.length!==1||rows[0].textContent!=='Context compacted')
    throw new Error('Compaction should leave one history entry and restore the active heading');
  api.syncTurnSnapshot({id:turnId,status:'inProgress',items:[{...item,id:'compact-2',startedAtMs:10,completedAtMs:null}]});
  if(title()!=='Compacting context…')throw new Error('Reopening a compacting turn should restore its status');
  api.syncTurnSnapshot({id:turnId,status:'interrupted',items:[]});
  if(document.querySelector('.context-compaction[data-active]'))throw new Error('Interrupted compaction stayed active');
  if(document.querySelector('.turn-working'))throw new Error('The status must stop with its turn');
  const other={id:'fresh',status:'inProgress',items:[{id:'first',type:'reasoning',content:['**Not a status**']}]};
  api.syncTurnSnapshot(other);
  if(title()!=='Working')throw new Error('Other turns and non-summary content must not provide the title');
  api.syncTurnSnapshot({...other,items:[{id:'second',type:'reasoning',summary:['**Recovered heading**']}]});
  if(title()!=='Recovered heading')throw new Error('Missing snapshot heading');
  api.syncTurnSnapshot({...other,status:'completed'});
});

console.log(JSON.stringify({running,completedLabel,syncing,recovered,openedThreadScrollGap,errors},null,2));
await browser.close();
if(errors.length||running.commandLabel!=='Running command'||running.commandOutput!=='starting tests\n'||running.interactiveCommand!=='echo interactive'||running.fileLabel!=='Editing files'||!running.filePath?.endsWith('runtime.ts')||!running.fileDiff?.includes('+new')||running.fileExpanded!=='true'||completedLabel?.trim()!=='Edited a file'||syncing.output!=='building\nbundled\n'||syncing.expanded!=='true'||!syncing.stopping||syncing.turnId!=='synced-turn'||!syncing.steering||!syncing.liveFile?.includes('host-live.ts')||!syncing.addedLine?.includes('+export const live = true;')||!syncing.deletedLine?.includes('−export const live = false;')||syncing.addedBackground===syncing.deletedBackground||!recovered.stopped||!recovered.reviewPath?.endsWith('host-live.ts')||!recovered.reviewText?.includes('export const live = true;')||!recovered.reviewText?.includes('export const live = false;')||recovered.reviewSource!=='fileChange'||openedThreadScrollGap>=2)process.exit(1);
