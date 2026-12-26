import { decodeXML } from 'entities/decode';

// Native voice handoffs store recent dialogue alongside the actual request.
// Only unwrap a whole handoff, never markup quoted in ordinary text or code.
export function voiceHandoff(text, preview = false) {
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
