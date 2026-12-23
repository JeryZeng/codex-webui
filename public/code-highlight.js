import hljs from "highlight.js/lib/core";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import xml from "highlight.js/lib/languages/xml";
import css from "highlight.js/lib/languages/css";
import json from "highlight.js/lib/languages/json";
import python from "highlight.js/lib/languages/python";
import bash from "highlight.js/lib/languages/bash";
import shell from "highlight.js/lib/languages/shell";
import swift from "highlight.js/lib/languages/swift";
import rust from "highlight.js/lib/languages/rust";
import go from "highlight.js/lib/languages/go";
import java from "highlight.js/lib/languages/java";
import c from "highlight.js/lib/languages/c";
import cpp from "highlight.js/lib/languages/cpp";
import csharp from "highlight.js/lib/languages/csharp";
import sql from "highlight.js/lib/languages/sql";
import yaml from "highlight.js/lib/languages/yaml";
import ini from "highlight.js/lib/languages/ini";
import markdown from "highlight.js/lib/languages/markdown";
import diff from "highlight.js/lib/languages/diff";
import kotlin from "highlight.js/lib/languages/kotlin";
import ruby from "highlight.js/lib/languages/ruby";
import php from "highlight.js/lib/languages/php";
import dockerfile from "highlight.js/lib/languages/dockerfile";
import powershell from "highlight.js/lib/languages/powershell";

for (const [name, grammar] of Object.entries({
  javascript, typescript, xml, css, json, python, bash, shell, swift, rust, go, java, c,
  cpp, csharp, sql, yaml, ini, markdown, diff, kotlin, ruby, php, dockerfile, powershell,
})) hljs.registerLanguage(name, grammar);

hljs.registerAliases(["zsh", "sh"], { languageName: "bash" });
hljs.registerAliases(["jsonc", "jsonl"], { languageName: "json" });

// Drafts change on every keystroke. Keep them out of the conversation code cache.
export function highlightDraft(source) {
  if (!source || source.length > 16000) return null;
  try {
    const { value } = hljs.highlight(source, { language: "markdown", ignoreIllegals: true });
    return value.includes('<span class=') ? value : null;
  } catch {
    return null;
  }
}

// Full Markdown is rendered again on each streaming delta. Reuse closed fences.
const recent = new Map();
const candidates = ["javascript", "typescript", "python", "bash", "json", "sql", "xml", "swift", "diff"];
export function highlightCode(code, language) {
  if (code.length > 50000 || (!language && code.length > 4000)) return null;
  if (language && !hljs.getLanguage(language)) return null;
  const key = language + "\n" + code;
  if (recent.has(key)) return recent.get(key);
  try {
    const result = language
      ? hljs.highlight(code, { language, ignoreIllegals: true })
      : hljs.highlightAuto(code, candidates);
    const html = language || result.relevance >= 2 ? result.value : null;
    if (recent.size >= 24) recent.delete(recent.keys().next().value);
    recent.set(key, html);
    return html;
  } catch {
    return null;
  }
}
