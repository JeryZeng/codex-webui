import { marked } from 'marked';
import { decodeHTMLStrict } from 'entities/decode';

// Bound parsing and the server's preview cache, but leave room for link targets
// and formatting beyond the visible excerpt.
export const notificationSourceLimit = 8192;

function plain(token) {
  switch (token.type) {
    case 'space': case 'br': case 'hr': return ' ';
    case 'code': case 'codespan': case 'escape': return token.text;
    case 'list': return token.items.map(plain).join(' ');
    case 'table': return [token.header, ...token.rows]
      .map(row => row.map(cell => cell.tokens.map(plain).join('')).join(' ')).join(' ');
    case 'html': return decodeHTMLStrict(token.text.replace(/<!--[\s\S]*?-->|<[^>]*>/g, ' '));
    case 'blockquote': case 'list_item': return token.tokens.map(plain).join(' ');
    default:
      // Links, images and inline formatting contribute only their visible text.
      if (token.tokens) return token.tokens.map(plain).join('');
      // Chinese punctuation directly followed by text can leave emphasis unparsed.
      return decodeHTMLStrict((token.text || '').replace(/\*\*(?=\S)(.+?\S|\S)\*\*/g, '$1'));
  }
}

export function notificationText(value, limit = notificationSourceLimit) {
  if (typeof value !== 'string' || !value) return '';
  try {
    const blocks = marked.lexer(value.slice(0, notificationSourceLimit), { gfm: true });
    const text = blocks.map(plain).join(' ').replace(/\s+/g, ' ').trim();
    return Array.from(text).slice(0, limit).join('').trimEnd();
  } catch {
    // Keep the status notification even when a malformed preview cannot be parsed.
    return '';
  }
}
