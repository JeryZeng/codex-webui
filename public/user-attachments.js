import { decodeXML } from 'entities/decode';
import { localImageUrl } from './rendering.js';

const supported = /\.(?:avif|bmp|gif|jpe?g|png|webp)$/i;
const inline = /^data:image\/(?:avif|bmp|gif|jpeg|png|webp);base64,/i;

export function isImageFile(file) {
  return /^image\//i.test(file.type) || /\.(?:avif|bmp|gif|heic|heif|ico|jpe?g|jfif|png|svg|tiff?|webp)$/i.test(file.name);
}

export const maxImageBytes = 25 * 1024 * 1024;

// Only the final UserInput crosses the network. Decode locally before accepting
// the selection so a broken or unsupported photo never falls back to file upload.
export async function readImage(file, signal) {
  const image = new Image();
  const url = URL.createObjectURL(file);
  try {
    image.src = url;
    await image.decode();
    signal.throwIfAborted();
    const format = supported.exec(file.name)?.[0].slice(1).toLowerCase();
    const mime = (file.type.startsWith('image/') ? file.type : 'image/' + format).replace(/jpg$/, 'jpeg');
    if (/^image\/(png|jpeg|webp|gif)$/.test(mime)) {
      const reader = new FileReader();
      return await new Promise((resolve,reject) => {
        const abort = () => reader.abort();
        reader.onloadend = () => signal.removeEventListener('abort', abort);
        reader.onabort = () => reject(signal.reason);
        reader.onerror = () => reject(reader.error);
        reader.onload = () => resolve({type:'image', url:reader.result});
        signal.addEventListener('abort',abort,{once:true});
        reader.readAsDataURL(file.slice(0,file.size,mime));
      });
    }
    // Convert HEIC and other browser-decodable formats to a model input format.
    const canvas = document.createElement('canvas');
    const scale = Math.min(1, 4096 / Math.max(image.naturalWidth, image.naturalHeight));
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
    const context = canvas.getContext('2d');
    context.drawImage(image,0,0,canvas.width,canvas.height);
    const heic = /heic|heif/i.test(mime) || /\.hei[cf]$/i.test(file.name);
    const data = heic ? canvas.toDataURL('image/jpeg',0.94) : canvas.toDataURL('image/png');
    if (!inline.test(data)) throw new Error('Image unavailable');
    return {type:'image',url:data};
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Native voice handoffs store recent dialogue alongside the actual request.
// Only unwrap a whole handoff, never markup quoted in ordinary text or code.
function voiceHandoff(text, preview = false) {
  const source = text.trim();
  if (!source.startsWith('<realtime_delegation>')) return null;
  // An end-of-call flush carries an internal instruction in <input>.
  // Only display the attributed transcript, never that instruction.
  const tail = /^<realtime_delegation>\s*<source>\s*transcript_tail_flush\s*<\/source>\s*/.exec(source);
  if (tail) {
    if (preview) return {text:'',voice:'ended'};
    const match = /^<input>.*?<\/input>\s*(?:<transcript_delta>(.*)<\/transcript_delta>\s*)?<\/realtime_delegation>$/s.exec(source.slice(tail[0].length));
    if (!match) return null;
    const parts = (match[1] || '').split(/^[ \t]*(user|assistant)[ \t]*[:：][ \t]*/m);
    const transcript = [];
    for (let i = 1; i < parts.length; i += 2) {
      const line = decodeXML(parts[i + 1].trim());
      if (line) transcript.push({role:parts[i], text:line});
    }
    return {text:'', voice:'ended', transcript};
  }
  const match = preview
    ? /^<realtime_delegation>\s*<input>(.*?)(?:<\/input>|$)/s.exec(source)
    : /^<realtime_delegation>\s*<input>(.*?)<\/input>\s*(?:<transcript_delta>(.*)<\/transcript_delta>\s*)?<\/realtime_delegation>$/s.exec(source);
  if (!match) return null;
  const input = decodeXML(match[1].trim());
  // A callback can repeat the last user line, followed by the assistant's
  // new speech. A fresh utterance normally ends with a user line instead.
  const parts = (match[2] || '').split(/^[ \t]*(user|assistant)[ \t]*[:：][ \t]*/m);
  const lastUser = parts.lastIndexOf('user');
  const afterUser = lastUser > 0 && parts[lastUser + 2] === 'assistant' &&
    parts[lastUser + 3].trim() && decodeXML(parts[lastUser + 1].trim()) === input;
  return {text:input, voice:input && afterUser ? 'followup' : 'request'};
}

export function voiceInputText(text, preview = false) {
  return voiceHandoff(text, preview)?.text ?? null;
}

// The live rollout uses snake_case, whereas the app-server API uses camelCase.
// Queued local images can return as embedded image data after the server reads them.
export function userInputParts(content = []) {
  const images = [], lines = [];
  for (const part of content) {
    if (part.type === 'text' && typeof part.text === 'string') {
      const spoken = voiceHandoff(part.text);
      if (spoken !== null) {
        // Speech is plain text, including anything resembling an upload marker.
        if (content.length === 1) return {...spoken, images};
        lines.push(spoken.text);
        continue;
      }
      for (const line of part.text.split('\n')) {
        // Only recognize the exact upload markers emitted by older WebUI versions.
        const marker = /^Attached file: ("(?:[^"\\]|\\.)*")(?:[ \t]+(.*))?\r?$/.exec(line);
        if (marker) {
          try {
            const path = JSON.parse(marker[1]);
            if (/^(?:[a-z]:)?[\\/](?:.*[\\/])?tmp[\\/]attachment-[\w-]+[\\/][^\\/]+$/i.test(path) && supported.test(path)) {
              images.push({type:'localImage', path});
              if (marker[2]) lines.push(marker[2]);
              continue;
            }
          } catch { /* Keep ordinary text intact. */ }
        }
        lines.push(line);
      }
    } else if ((part.type === 'localImage' || part.type === 'local_image') && part.path) {
      images.push({type:'localImage', path:part.path});
    } else if (part.type === 'image' || part.type === 'input_image') {
      const url = part.url || part.image_url || part.imageUrl;
      if (typeof url === 'string' && (inline.test(url) || /^https?:\/\//i.test(url))) images.push({type:'image', url});
    }
  }
  return {text:lines.join('\n'), images};
}

export function imageButton(part, title) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'message-image-button';
  const image = new Image();
  image.className = 'message-image';
  image.alt = part.path?.split(/[\\/]/).pop() || title;
  image.decoding = 'async';
  image.loading = 'lazy';
  image.referrerPolicy = 'no-referrer';
  const src = part.path ? localImageUrl(part.path) : part.url;
  // The native file viewer handles local URLs. Avoid duplicating a data URI in the DOM.
  button.dataset.imageSrc = part.path ? src : '';
  button.dataset.imageTitle = image.alt;
  if (part.path) button.dataset.imagePath = part.path;
  button.append(image);
  image.src = src;
  return button;
}
