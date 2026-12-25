// The cache is disposable. Keep only small completed summaries in this tab,
// isolated by gateway origin and runtime. Live snapshots stay in memory.
export function historyCache(runtime, storage) {
  const key='codex-webui:history:v1:'+runtime;
  let entries;
  try { storage??=globalThis.sessionStorage; entries=new Map(JSON.parse(storage.getItem(key)||'[]')); }
  catch { entries=new Map(); }
  function save(id,page) {
    const had=entries.delete(id);
    if(page?.data?.length){
      // Never persist tool output. Big pages (including inline photos) and
      // running work get a text-only preview, never a reusable wire revision.
      const reusable=page.stamp && page.data.every(turn=>turn.status==='completed' &&
        !turn.process?.automations.length && !turn.process?.sideTasks.length &&
        turn.items.every(it=>it.type==='agentMessage' || it.type==='userMessage'));
      let json=reusable ? JSON.stringify(page) : '';
      if(!json || json.length>128*1024){
        const data=page.data.map(turn=>({items:turn.items.flatMap(item=>{
          if(item.type==='agentMessage' && typeof item.text==='string')
            return [{type:'agentMessage',text:item.text.slice(-3000)}];
          if(item.type!=='userMessage')return [];
          const text=(item.content||[]).filter(part=>part.type==='text').map(part=>part.text).join('\n');
          return [{type:'userMessage',content:[{type:'text',text:text.slice(0,1800)}]}];
        }).slice(-6)}));
        json=JSON.stringify({preview:true,data});
      }
      if(json.length<=128*1024)entries.set(id,json);
    }
    if(!had&&!entries.has(id))return;
    while(entries.size>8 || [...entries.values()].reduce((n,s)=>n+s.length,0)>512*1024)
      entries.delete(entries.keys().next().value);
    try {
      if(entries.size)storage.setItem(key,JSON.stringify([...entries]));
      else storage.removeItem(key);
    } catch { /* Native WebViews can disable session storage. */ }
  }
  function clear(){
    entries.clear();
    try { storage.removeItem(key); } catch {}
  }
  return {save,clear,read(id) {
    try {
      const page=JSON.parse(entries.get(id)||'null');
      return (page?.stamp || page?.preview) && Array.isArray(page.data) ? page : null;
    } catch { return null; }
  }};
}

// The wire base is independent of DOM updates and live notifications. Never
// apply a patch to an optimistic message, a different conversation or a
// snapshot that arrived out of order.
export function applyHistoryUpdate(previous,reply) {
  if(reply.turn)return reply.turn;
  const turn=previous?.turn;
  if(!turn || !reply.base || reply.base!==previous.revision || reply.header?.id!==turn.id ||
      !Number.isSafeInteger(reply.length) || reply.length<0 || reply.length>turn.items.length+reply.changes.length)return null;
  const items=turn.items.slice(0,reply.length);
  for(const {index,item,append} of reply.changes){
    if(!Number.isInteger(index)||index<0||index>=reply.length||index>items.length)return null;
    if(append){
      const old=items[index];
      if(!['text','aggregatedOutput'].includes(append)||old?.id!==item.id||typeof old[append]!=='string')return null;
      items[index]={...item,[append]:old[append]+item[append]};
    }else items[index]=item;
  }
  return items.length===reply.length ? {...reply.header,items} : null;
}
