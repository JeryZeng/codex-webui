// A language tag wins over heuristics. Untagged flowcharts need a direction
// and a second line (or a semicolon), so prose and ordinary code stay code.
export function isMermaid(lang, text) {
  const language = (lang || '').toLowerCase().split(/\s/)[0];
  if (language === 'mermaid') return true;
  return /^(?:text|plaintext|txt)?$/.test(language)
    && /^\s*(?:%%[^\n]*\n\s*)*(?:(?:flowchart|graph)[ \t]+(?:TB|TD|BT|RL|LR)|sequenceDiagram)[ \t]*(?:;|\r?\n)/.test(text);
}

let diagrams;
function loadDiagrams() {
  if (diagrams) return diagrams;
  // Keep Mermaid's temporary layout nodes and styles out of the chat. The
  // standalone Markdown reader already has its own restrictive content policy.
  const frame = document.querySelector('#conversation') ? document.createElement('iframe') : null;
  if (frame) {
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:1000px;height:1px;pointer-events:none';
    document.body.append(frame);
    const policy = document.createElement('meta');
    policy.httpEquiv = 'Content-Security-Policy';
    policy.content = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'";
    frame.contentDocument.head.append(policy);
  }
  const doc = frame?.contentDocument || document;
  const script = doc.createElement('script');
  diagrams = new Promise((resolve,reject) => {
    script.src = '/vendor/mermaid.min.js';
    script.onerror = reject;
    script.onload = () => {
      try {
        const engine = doc.defaultView.mermaid;
        engine.initialize({startOnLoad:false, securityLevel:'strict',htmlLabels:false,
          theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'default',
          suppressErrorRendering:true,maxTextSize:50000,maxEdges:500});
        resolve(engine);
      } catch (error) { reject(error); }
    };
    doc.head.append(script);
  }).catch(error => {
    diagrams = undefined;
    script.remove();
    frame?.remove();
    throw error;
  });
  return diagrams;
}

let counter = 0;
async function draw(box, pre, text, label, t) {
  try {
    if (text.length > 50000) throw new Error('Diagram too large');
    const engine = await loadDiagrams();
    if (!box.isConnected) return;
    const {svg} = await engine.render('chart' + (++counter), text);
    // Keep all SVG links and event handlers out of the interactive document.
    const img = new Image();
    img.className = 'diagram';
    img.alt = 'Mermaid';
    const src = URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
    try {
      img.src = src;
      await img.decode();
    } finally { URL.revokeObjectURL(src); }
    if (!box.isConnected) return;
    const width = /viewBox="[^"]*?\s+([\d.]+)\s+[\d.]+"|max-width:\s*([\d.]+)px/.exec(svg);
    if (width) img.width = Math.ceil(Number(width[1] || width[2]));
    const view = document.createElement('div');
    view.className = 'diagram-view';
    view.append(img);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.textContent = t('Source');
    toggle.onclick = () => {
      pre.hidden = !pre.hidden;
      view.hidden = !pre.hidden;
      toggle.textContent = t(pre.hidden ? 'Source' : 'Diagram');
    };
    label.after(toggle);
    pre.hidden = true;
    pre.after(view);
    return true;
  } catch {
    label.textContent = t('Mermaid · Could not render, showing source');
  }
}

export function codeListing(pre, lang, t, onDraw) {
  const text = pre.textContent;
  const diagram = isMermaid(lang, text);
  const box = document.createElement('div');
  box.className = diagram ? 'mermaid-block listing' : 'listing';
  const bar = document.createElement('header'), label = document.createElement('span');
  label.textContent = diagram ? 'Mermaid' : lang || 'text';
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.textContent = t('Copy');
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = t('Copied'); }
    catch { copy.textContent = t('Copy failed'); }
    setTimeout(()=>{copy.textContent = t('Copy');},1600);
  };
  bar.append(label,copy);
  pre.replaceWith(box);
  box.append(bar,pre);
  if (diagram) void draw(box,pre,text,label,t).then(drawn => { if (drawn) onDraw?.(); });
  return box;
}

// Streaming repaints replace the whole answer. Reattach completed blocks so
// later deltas preserve the chosen view and never re-run layout for that chart.
const previous = new WeakMap();
export function renderDiagrams(body, t, onDraw) {
  const last = previous.get(body);
  const blocks = Array.from(body.querySelectorAll('pre[data-mermaid]'), (pre,index) => {
    const text = pre.textContent;
    if (last?.[index]?.text === text) {
      pre.replaceWith(last[index].box);
      return last[index];
    }
    return {text, box:codeListing(pre,'mermaid',t,onDraw)};
  });
  previous.set(body,blocks);
}
