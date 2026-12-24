import { Marked } from 'marked';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { highlightCode } from './code-highlight.js';

const article = document.querySelector('#document');
const inlineImage = /^data:image\/(?:png|jpe?g|gif|webp|avif);base64,[\w+/=]+$/i;
const remote = /^https?:\/\//i;
const escape = text => text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function decode(text) {
  try { return decodeURIComponent(text); } catch { return text; }
}

// Resolve against the document, never the WebView URL or the last selected chat.
// The existing authenticated endpoints check the canonical path and access roots.
function resolver(fileURL) {
  const entry = new URL(fileURL);
  if (entry.origin !== location.origin || entry.pathname !== '/api/files/download') throw new Error('Invalid document');
  const path = decode(entry.searchParams.get('path') || '').replaceAll('\\','/');
  const cwd = (entry.searchParams.get('cwd') || '').replaceAll('\\','/');
  const runtime = entry.searchParams.get('runtime') || (/^\/?[a-z]:\//i.test(path) || /^[a-z]:\//i.test(cwd) ? 'windows' : 'wsl');
  const dir = path.slice(0, path.lastIndexOf('/') + 1);
  return (href, image = false) => {
    if (!href || href.startsWith('//') || /[\x00-\x1f]/.test(href)) return null;
    if (image && inlineImage.test(href)) return href;
    if (remote.test(href)) return image ? null : href;
    const raw = href.replace(/^(?:file:\/\/|sandbox:)/i, '');
    const match = raw.match(/^([^?#]+?)(?:(?:#L|:)(\d+)(?:-L?(\d+))?)?$/i);
    if (!match) return null;
    let target = decode(match[1]).replaceAll('\\','/');
    if (!target || target.startsWith('//') || (/^[a-z][a-z\d+.-]*:/i.test(target) && !/^[a-z]:\//i.test(target))) return null;
    if (!/^(?:\/|~\/|[a-z]:\/)/i.test(target)) target = dir + target;
    const url = new URL(image ? '/api/images/local' : '/api/files/download',location.origin);
    url.searchParams.set('runtime',runtime);
    url.searchParams.set('path',runtime === 'windows' || !image ? encodeURIComponent(target) : target);
    if (cwd) url.searchParams.set('cwd',cwd);
    if (match[2]) url.searchParams.set('start',match[2]);
    if (match[3]) url.searchParams.set('end',match[3]);
    return url.href;
  };
}

function markup(source) {
  // Defer URL assignment until after sanitization. Raw HTML has no way to
  // create requests, event attributes, native actions, or renderer placeholders.
  const refs = [];
  const math = {
    name: 'formula', level: 'inline',
    start(text) { return text.search(/\$|\\[([]/); },
    tokenizer(text) {
      const m = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)|\$(?!\s)([^\n$]+?)\$(?!\d))/.exec(text);
      if (!m || (m[4] && /^\d+(?:\.\d+)?(?:\s|$)/.test(m[4]))) return;
      return { type:'formula', raw:m[0], formula:m[1] || m[2] || m[3] || m[4], display:!!(m[1] || m[2]) };
    },
    renderer(token) { return '<span data-formula="' + (refs.push(token)-1) + '"></span>'; }
  };
  const parser = new Marked({ gfm:true, breaks:false, extensions:[math], renderer:{
    html({text}) {
      return /^<\/?(?:br|kbd|sup|sub|details|summary|mark|u|hr)\s*\/?\s*>$/i.test(text.trim()) ? text : escape(text);
    },
    link(token) {
      return '<a data-ref="' + (refs.push(token)-1) + '">' + this.parser.parseInline(token.tokens) + '</a>';
    },
    image(token) { return '<span data-photo="' + (refs.push(token)-1) + '"></span>'; },
    code({text,lang}) {
      return '<pre><code data-lang="' + escape((lang || '').split(/\s/)[0]) + '">' + escape(text) + '</code></pre>';
    }
  }});
  const fragment = DOMPurify.sanitize(parser.parse(source), {
    RETURN_DOM_FRAGMENT:true,
    ALLOWED_TAGS:['a','blockquote','br','code','del','details','em','h1','h2','h3','h4','h5','h6','hr','input','kbd','li','mark','ol','p','pre','span','strong','sub','summary','sup','table','tbody','td','th','thead','tr','u','ul'],
    ALLOWED_ATTR:['align','checked','disabled','start','type','data-ref','data-photo','data-formula','data-lang'],
    ALLOW_DATA_ATTR:false, ALLOW_ARIA_ATTR:false
  });
  return {fragment,refs};
}

function links(root,refs,resolve) {
  const headings = new Map();
  for (const h of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
    const base = h.textContent.trim().toLowerCase().replace(/[^\p{L}\p{N}_\s-]/gu,'').replace(/\s/g,'-');
    let slug = base;
    for (let n=1; headings.has(slug); n++) slug = base + '-' + n;
    headings.set(slug,h);
  }
  for (const a of root.querySelectorAll('a[data-ref]')) {
    const {href} = refs[a.dataset.ref];
    if (href.startsWith('#')) {
      a.href = '#';
      a.onclick = event => { event.preventDefault(); headings.get(decode(href.slice(1)))?.scrollIntoView(); };
    } else {
      const url = resolve(href);
      if (url) a.href = url;
      else a.replaceWith(...a.childNodes);
    }
  }
  for (const slot of root.querySelectorAll('[data-photo]')) {
    const {href,text} = refs[slot.dataset.photo];
    const src = resolve(href,true);
    const a = document.createElement('a');
    if (!src) {
      a.textContent = text || '图片';
      if (remote.test(href)) a.href = href;
      slot.replaceWith(a);
      continue;
    }
    const img = new Image();
    img.alt = text || '图片';
    img.loading = 'lazy';
    img.src = src;
    if (slot.closest('a') || inlineImage.test(src)) slot.replaceWith(img);
    else { a.href = src; a.append(img); slot.replaceWith(a); }
  }
}
function wrap(node, className) {
  const box = document.createElement('div');
  box.className = className;
  node.replaceWith(box);
  box.append(node);
  return box;
}

let diagrams;
function loadDiagrams() {
  return diagrams ??= new Promise((resolve,reject) => {
    const script = document.createElement('script');
    script.src = '/vendor/mermaid.min.js';
    script.onerror = reject;
    script.onload = () => {
      try {
        const engine = window.mermaid;
        engine.initialize({startOnLoad:false, securityLevel:'strict',htmlLabels:false,
          theme:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'default',
          suppressErrorRendering:true,maxTextSize:50000,maxEdges:500});
        resolve(engine);
      } catch (error) { reject(error); }
    };
    document.head.append(script);
  });
}

async function diagram(pre,text,label) {
  try {
    const engine = await loadDiagrams();
    if (!pre.isConnected) return;
    const {svg} = await engine.render('chart'+crypto.randomUUID().replaceAll('-',''), text);
    // SVG in an image cannot add event handlers or links to the reader DOM.
    const img = new Image();
    img.className = 'diagram';
    img.alt = 'Mermaid';
    const src = URL.createObjectURL(new Blob([svg],{type:'image/svg+xml'}));
    try {
      img.src = src;
      await img.decode();
      const width = /viewBox="[^"]*?\s+([\d.]+)\s+[\d.]+"|max-width:\s*([\d.]+)px/.exec(svg);
      if (width) img.width = Math.ceil(Number(width[1] || width[2]));
      wrap(pre,'scroller').replaceChildren(img);
    } finally { URL.revokeObjectURL(src); }
  } catch { label.textContent = 'Mermaid · 无法绘制，显示源码'; }
}

function listing(code) {
  const lang = code.dataset.lang.toLowerCase(), pre = code.parentElement, text = code.textContent;
  const bar = document.createElement('header'), label = document.createElement('span'), copy = document.createElement('button');
  label.textContent = lang || 'text';
  copy.textContent = '复制';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = '已复制'; }
    catch { copy.textContent = '复制失败'; }
    setTimeout(()=>{copy.textContent='复制';},1600);
  };
  bar.append(label,copy);
  wrap(pre,'listing').prepend(bar);
  if (lang === 'mermaid') void diagram(pre,text,label);
  else {
    const html = highlightCode(text,lang);
    if (html) code.innerHTML = html;
  }
}

window.renderMarkdownFile = (source,fileURL) => {
  const resolve = resolver(fileURL);
  const {fragment,refs} = markup(source);
  links(fragment,refs,resolve);
  for (const span of fragment.querySelectorAll('[data-formula]')) {
    const {formula,display} = refs[span.dataset.formula];
    katex.render(formula,span,{displayMode:display,throwOnError:false,trust:false,maxSize:30});
  }
  for (const table of fragment.querySelectorAll('table')) wrap(table,'scroller');
  article.replaceChildren(fragment);
  for (const code of article.querySelectorAll('pre > code')) listing(code);
  if (!article.textContent.trim() && !article.querySelector('img,hr')) article.textContent = '空文档';
  return true;
};
