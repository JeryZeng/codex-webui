import { expect, test } from 'bun:test';
import { recallQueued, steerQueued } from '../queued-message';
import { composerDrafts } from '../public/composer-drafts.js';
import { completionSound } from '../public/completion-sound.js';

const params = {threadId:'thread', queuedSubmissionId:'second', expectedTurnId:'running'};
const message = {id:'second', input:[{type:'text', text:'later'}], clientUserMessageId:'client'};
function fixture(fail?:string) {
  let deleted = false;
  const calls: {method:string, input:any}[] = [];
  async function rpc(method:string, input:any) {
    calls.push({method, input});
    if (method === 'thread/queue/list') return {data:[{id:'first'}, message]};
    if (method === 'thread/queue/delete') {
      if (deleted) return {deleted:false};
      deleted = true;
      return {deleted:true};
    }
    if (method === 'turn/steer' && fail) throw new Error(fail);
    return {};
  }
  return {rpc,calls};
}
test('only one of two simultaneous taps can steer the selected item', async () => {
  const {rpc,calls} = fixture();
  const results = await Promise.allSettled([steerQueued(rpc,params), steerQueued(rpc,params)]);
  expect(results.filter(r=>r.status==='fulfilled')).toHaveLength(1);
  const attempted = calls.filter(x=>x.method==='turn/steer');
  expect(attempted).toHaveLength(1);
  expect(attempted[0].input).toMatchObject({threadId:'thread', expectedTurnId:'running',
    input:message.input, clientUserMessageId:'client'});
});
test('restore a rejected steer, but do not duplicate an unacknowledged submission', async () => {
  const rejected = fixture('No active turn');
  await expect(steerQueued(rejected.rpc,params)).rejects.toThrow('queued again');
  expect(rejected.calls.at(-1)).toMatchObject({method:'thread/queue/add', input:{input:message.input, clientUserMessageId:'client'}});
  const timeout = fixture('request timed out');
  await expect(steerQueued(timeout.rpc,params)).rejects.toThrow('before resending');
  expect(timeout.calls.some(c=>c.method==='thread/queue/add')).toBe(false);
});
test('native drafts ignore late reads and acknowledgements for other conversations and newer edits', async () => {
  const input = {value:''}, values = new Map(), reads: Function[] = [];
  const native = {postMessage:async ({key,value}:any) => {
    if (value !== undefined) { values.set(key,value); return; }
    return new Promise(resolve=>reads.push(()=>resolve(values.get(key))));
  }};
  const old = globalThis.window;
  try {
    (globalThis as any).window = {webkit:{messageHandlers:{codexDrafts:native}}};
    const drafts = composerDrafts(input,()=>{},()=>{throw new Error('unexpected storage failure')});
    const openA = drafts.open('thread:a');
    input.value = 'first';
    drafts.save();
    reads.shift()!();
    await openA;
    const pending = drafts.submitting();
    values.set('thread:b','other');
    const openB = drafts.open('thread:b');
    pending.accepted();
    reads.shift()!();
    await openB;
    expect(input.value).toBe('other');
    expect(values.get('thread:a')).toBe('');
    const next = drafts.submitting();
    input.value = 'new text';
    drafts.save();
    next.accepted();
    expect(next.restore()).toBe(false);
    expect(values.get('thread:b')).toBe('new text');
    const newTask = drafts.open('new:work');
    reads.shift()!();
    await newTask;
    input.value='start';
    const starting=drafts.submitting();
    input.value='';
    starting.created('c');
    expect(starting.restore()).toBe(true);
    expect(input.value).toBe('start');
    expect(values.get('new:work')).toBe('');
    expect(values.get('thread:c')).toBe('start');
  } finally {
    if (old) globalThis.window=old; else delete (globalThis as any).window;
  }
});
test('a browser chimes only once for successful completion and leaves iOS alerts to the app', () => {
  const global = globalThis as any;
  const {window,AudioContext,document} = global;
  const handlers:any = {};
  let tones=0;
  class Audio {
    state='running';
    resume() {return Promise.resolve();}
    createOscillator() {return {frequency:{},connect:(v:any)=>v,start:()=>tones++,stop(){}};}
    createGain() {return {connect(){},gain:{setValueAtTime(){},linearRampToValueAtTime(){},exponentialRampToValueAtTime(){}}};}
  }
  try {
    global.AudioContext=Audio;
    global.window={AudioContext:Audio};
    global.document={addEventListener:(name:string,cb:Function)=>handlers[name]=cb};
    const chime=completionSound();
    handlers.pointerup();
    chime({id:'1',status:'completed'});
    expect(tones).toBe(2);
    chime({id:'1',status:'completed'});
    chime({id:'2',status:'interrupted'});
    global.window.webkit={messageHandlers:{mobile:{}}};
    completionSound()({id:'3',status:'completed'});
    expect(tones).toBe(2);
  } finally {
    for (const [name,value] of Object.entries({window,AudioContext,document})) {
      if(value===undefined) delete global[name]; else global[name]=value;
    }
  }
});

test('native image drafts are scoped, survive a failed send and clear on acceptance', async () => {
  const input = {value:''}, images:any[] = [], storage = new Map();
  let imageWrites=0;
  const native = {postMessage:async ({key,value}:any)=>{
    if (value === undefined) return storage.get(key) || '';
    if (value.includes('data:image/')) imageWrites++;
    if (value) storage.set(key,value);
    else storage.delete(key);
  }};
  const old = globalThis.window;
  try {
    (globalThis as any).window={webkit:{messageHandlers:{codexDrafts:native}}};
    const drafts=composerDrafts(input,()=>{},()=>{throw Error('unexpected failure')},images);
    await drafts.open('new:project');
    const part={type:'image',url:'data:image/png;base64,iVBORw0KGgo='};
    images.push(part);
    drafts.save();
    input.value='Describe';
    drafts.save();
    expect(imageWrites).toBe(1);
    await drafts.open('thread:b');
    expect(images).toEqual([]);
    await drafts.open('new:project');
    expect(images).toEqual([part]);
    const pending=drafts.submitting();
    input.value='';
    images.length=0;
    pending.created('a');
    expect(pending.restore()).toBe(true);
    expect(images).toEqual([part]);
    expect(input.value).toBe('Describe');
    drafts.submitting().accepted();
    expect(storage.size).toBe(0);
    expect(images).toEqual([]);
  } finally {
    if(old)globalThis.window=old; else delete (globalThis as any).window;
  }
});

test('recall and steer cannot both claim the same message', async () => {
  const {rpc,calls} = fixture();
  const [edit,steer] = await Promise.allSettled([recallQueued(rpc,params),steerQueued(rpc,params)]);
  expect(edit).toMatchObject({status:'fulfilled',value:{input:message.input,clientUserMessageId:'client'}});
  expect(steer.status).toBe('rejected');
  expect(calls.every(c=>['thread/queue/list','thread/queue/delete'].includes(c.method))).toBe(true);
  await expect(recallQueued(rpc,params)).rejects.toThrow('already left');
});

test('recall leaves unsupported inputs in the server queue', async () => {
  const rpc = async (method:string) => {
    expect(method).toBe('thread/queue/list');
    return {data:[{...message,input:[{type:'audio',fileId:'voice'}]}]};
  };
  await expect(recallQueued(rpc,params)).rejects.toThrow('cannot be edited');
});

test('late recall restores the original draft and photos without changing the new conversation', async () => {
  const old = globalThis.window;
  const storage = new Map();
  const native = {postMessage:async ({key,value}:any)=>{
    if (value === undefined) return storage.get(key) || '';
    storage.set(key,value);
  }};
  try {
    (globalThis as any).window = {webkit:{messageHandlers:{codexDrafts:native}}};
    const input = {value:''}, images:any[] = [];
    const drafts = composerDrafts(input,()=>{},()=>{throw Error('unexpected storage error')},images);
    await drafts.open('thread:a');
    input.value = 'Original draft';
    drafts.save();
    await drafts.open('thread:b');
    input.value = 'Other conversation';
    const image={type:'image',url:'data:image/png;base64,iVBORw0KGgo='};
    await drafts.append({text:'Recalled',images:[image]},'thread:a');
    expect(input.value).toBe('Other conversation');
    expect(images).toEqual([]);
    await drafts.open('thread:a');
    expect(input.value).toBe('Original draft\n\nRecalled');
    expect(images).toEqual([image]);
  } finally {
    if (old) globalThis.window=old; else delete (globalThis as any).window;
  }
});
