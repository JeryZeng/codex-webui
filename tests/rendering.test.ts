import { describe, expect, test } from "bun:test";
import { isImageFile, userInputParts, voiceInputText } from '../public/user-attachments.js';
import { agentMessageText, isImageReference, itemImageReferences, localDownloadUrl, localImageUrl, parseFileReference, renderAssistantMarkdown, renderItemImages } from "../public/rendering.js";

describe("assistant Markdown and LaTeX rendering", () => {
  test("renders headings, lists and fenced code blocks", () => {
    const html = renderAssistantMarkdown("## Result\n\n- one\n- two\n\n```ts\nconst x = 1 < 2;\n```");
    expect(html).toContain("<h2>Result</h2>");
    expect(html).toContain("<li>one</li>");
    expect(html).toContain('class="language-ts"');
    expect(html).toContain('<span class="hljs-keyword">const</span>');
    expect(html.replace(/<[^>]+>/g, "")).toContain("const x = 1 &lt; 2;");
  });

  test("only mark completed Mermaid fences, with escaped source and conservative language detection", () => {
    const flow = 'flowchart TB\nU[用户] --> MIC[麦克风]';
    for (const lang of ["mermaid", "Mermaid", "text", ""]) {
      const open = "~~~" + lang + "\n" + flow;
      expect(renderAssistantMarkdown(open)).not.toContain("data-mermaid");
      expect(renderAssistantMarkdown(open + "\n~~~")).toContain("<pre data-mermaid>");
    }
    expect(renderAssistantMarkdown("~~~js\n" + flow + "\n~~~")).not.toContain("data-mermaid");
    expect(renderAssistantMarkdown("~~~mermaid\nA[<script>bad</script>]\n~~~")).toContain("&lt;script&gt;");
  });

  test("renders inline and display LaTeX with KaTeX markup", () => {
    const html = renderAssistantMarkdown("Inline $E=mc^2$ and display:\n\n$$\\int_0^1 x^2 dx$$");
    expect(html).toContain('class="katex"');
    expect(html).toContain('class="katex-display"');
  });

  test("renders Codex \\(...\\) and \\[...\\] LaTeX delimiters", () => {
    const html = renderAssistantMarkdown("已定义：\n\\[\n\\rho=\\frac{|I|}{I_{\\mathrm{lim}}}\n\\]\n\n\\(\\rho\\) 越接近 1。");
    expect(html).toContain('class="katex-display"');
    expect(html).toContain('class="katex"');
    // The delimiters must be consumed, not escaped into literal "[ ... ]" text.
    expect(html).not.toContain("\\]");
    expect(html).not.toContain("\\)");
    expect(html).toContain("越接近 1");
  });

  test("leaves \\(...\\) inside code spans and fences untouched", () => {
    const html = renderAssistantMarkdown("`\\(x\\)` 保持原样\n\n```\n\\[y\\]\n```");
    expect(html).toContain("\\(x\\)");
    expect(html).toContain("\\[y\\]");
    expect(html).not.toContain('class="katex"');
  });

  test("bolds Chinese text against adjacent CJK without needing a space", () => {
    const html = renderAssistantMarkdown("**首轮可以用 T16。**原 sim 保留样本。\n\n原**“重点”**后文");
    expect(html).toContain("<strong>首轮可以用 T16。</strong>原 sim");
    expect(html).toContain("原<strong>“重点”</strong>后文");
    expect(html).not.toContain("**");
  });

  test("keeps bold inside code and leaves English emphasis unchanged", () => {
    const html = renderAssistantMarkdown("`**不该加粗**`\n\n```\n**块内**\n```\n\n**bold**text");
    expect(html).toContain("**不该加粗**");
    expect(html).toContain("**块内**");
    expect(html).toContain("<strong>bold</strong>text");
  });

  test("Windows drive links survive Markdown separator encoding for file and image previews", () => {
    const html = renderAssistantMarkdown("[read](D:\\work\\README.md) [source](D:\\work\\app.ts:13) ![img](D:\\work\\a.png)", {cwd:"D:/work"});
    expect(html).toContain('data-file-preview="/api/files/download?path=D%3A%2Fwork%2FREADME.md&amp;cwd=D%3A%2Fwork"');
    expect(html).toContain('data-file-reference="D:/work/app.ts" data-file-line-start="13"');
    expect(html).toContain('data-image-src="/api/images/local?path=D%3A%2Fwork%2Fa.png&amp;cwd=D%3A%2Fwork"');
    expect(parseFileReference("D:%5cwork%5Cfile%23a.txt")?.path).toBe("D:/work/file%23a.txt");
    expect(parseFileReference("D:/work/app.ts#L12-L18")).toEqual({path:"D:/work/app.ts",lineStart:12,lineEnd:18});
    expect(parseFileReference("https://example.org/app.ts#L12")).toBeNull();
    expect(parseFileReference("%5C?%5CD:%5Cwork%5Cfile.txt")?.path).toBe("D:/work/file.txt");
    expect(parseFileReference("https://example.org/D:%5Cwork%5Ca.png")).toBeNull();
  });

  test("does not allow raw script or javascript links", () => {
    const html = renderAssistantMarkdown('<script>alert(1)</script> [bad](javascript:alert(1))');
    expect(html).not.toContain("<script");
    expect(html).not.toContain("javascript:");
    expect(html).toContain("&lt;script&gt;");
  });

  test("keeps dollar amounts as text rather than math", () => {
    const html = renderAssistantMarkdown("The price is $5 and the total is $10.");
    expect(html).not.toContain('class="katex"');
    expect(html).toContain("$5");
  });

  test("normalizes structured agent output without changing streamed text", () => {
    expect(agentMessageText({ text: "Direct message" })).toBe("Direct message");
    expect(agentMessageText({ content: [{ type: "text", text: "Part one" }, { type: "output_text", text: " and two" }] })).toBe("Part one and two");
    expect(agentMessageText({ content: [{ type: "text", value: "Fallback" }] }, "Previous output")).toBe("Fallback");
  });

  test("hides internal memory metadata and renders Codex output citations as downloads", () => {
    const source = `Workbook ready.\n\n:codex-file-citation{path="/Users/home/Downloads/旅行 计划.xlsx" purpose="output" artifact_kind="workbook"}\n\n<oai-mem-citation>\n<citation_entries>\nMEMORY.md:158-189|note=[internal note]\n</citation_entries>\n<rollout_ids>\n019fc280-1ca5-7e50-934b-ad65b18d398c\n</rollout_ids>\n</oai-mem-citation>`;
    const text = agentMessageText({ text: source });
    const html = renderAssistantMarkdown(source, { cwd: "/Users/home" });
    expect(text).toBe('Workbook ready.\n\n:codex-file-citation{path="/Users/home/Downloads/旅行 计划.xlsx" purpose="output" artifact_kind="workbook"}');
    expect(html).toContain('class="file-citation file-download"');
    expect(html).toContain('data-file-download="/Users/home/Downloads/旅行 计划.xlsx"');
    expect(html).toContain('download="旅行 计划.xlsx"');
    expect(html).not.toContain("codex-file-citation");
    expect(html).not.toContain("MEMORY.md");
    expect(html).not.toContain("oai-mem-citation");
    expect(renderAssistantMarkdown('`:codex-file-citation{path="/tmp/literal.xlsx" purpose="output"}`')).toContain('codex-file-citation');
  });

  test("renders file citations separately from external links", () => {
    const html = renderAssistantMarkdown("Changed [app.js](/Users/home/Projects/codex-webui/public/app.js:186-199) and [docs](https://example.com/docs).");
    expect(parseFileReference("/Users/home/Projects/codex-webui/public/app.js:186-199")).toEqual({ path: "/Users/home/Projects/codex-webui/public/app.js", lineStart: 186, lineEnd: 199 });
    expect(parseFileReference("https://example.com/docs")).toBeNull();
    expect(html).toContain('class="file-citation"');
    expect(html).toContain('data-file-reference="/Users/home/Projects/codex-webui/public/app.js"');
    expect(html).toContain('data-file-line-start="186"');
    expect(html).toContain('data-file-line-end="199"');
    expect(html).toContain('href="https://example.com/docs" target="_blank" rel="noopener noreferrer"');
  });

  test("downloads local files without line numbers and preserves sandbox links", () => {
    const html = renderAssistantMarkdown("[report](sandbox:/tmp/generated%20report.pdf) [source](/tmp/source.ts:12)", { cwd: "/tmp/project" });
    expect(parseFileReference("sandbox:/tmp/generated%20report.pdf")).toEqual({ path: "/tmp/generated%20report.pdf", lineStart: null, lineEnd: null });
    expect(localDownloadUrl("/tmp/generated%20report.pdf", "/tmp/project")).toBe("/api/files/download?path=%2Ftmp%2Fgenerated%2520report.pdf&cwd=%2Ftmp%2Fproject");
    expect(html).toContain('class="file-citation file-download"');
    expect(html).toContain('data-file-download="/tmp/generated%20report.pdf"');
    expect(html).toContain('href="/api/files/download?path=%2Ftmp%2Fgenerated%2520report.pdf&amp;cwd=%2Ftmp%2Fproject"');
    expect(html).toContain('download="generated report.pdf"');
    expect(html).toContain('class="file-citation" href="#file-reference" data-file-reference="/tmp/source.ts" data-file-line-start="12"');
  });

  test("routes local Markdown images through the authenticated image endpoint", () => {
    const html = renderAssistantMarkdown("![Screenshot](/tmp/codex-preview.png)", { cwd: "/tmp/project" });
    expect(isImageReference("/tmp/codex-preview.png")).toBe(true);
    expect(localImageUrl("/tmp/codex-preview.png", "/tmp/project")).toBe("/api/images/local?path=%2Ftmp%2Fcodex-preview.png&cwd=%2Ftmp%2Fproject");
    expect(html).toContain('class="message-image-button"');
    expect(html).toContain('data-image-path="/tmp/codex-preview.png"');
    expect(html).toContain('src="/api/images/local?path=%2Ftmp%2Fcodex-preview.png&amp;cwd=%2Ftmp%2Fproject"');
    expect(html).not.toContain('src="/tmp/codex-preview.png"');
  });

  test("makes local and remote image citations viewable while normal local files are downloadable", () => {
    const html = renderAssistantMarkdown("[local](/tmp/result.webp) [remote](https://example.com/result.jpg) [code](/tmp/result.ts)", { cwd: "/tmp" });
    expect(html).toContain('class="file-citation image-citation"');
    expect(html).toContain('data-image-src="/api/images/local?path=%2Ftmp%2Fresult.webp&amp;cwd=%2Ftmp"');
    expect(html).toContain('href="https://example.com/result.jpg" target="_blank" rel="noopener noreferrer" class="image-citation"');
    expect(html).toContain('class="file-citation file-download" href="/api/files/download?path=%2Ftmp%2Fresult.ts&amp;cwd=%2Ftmp"');
  });

  test("extracts structured agent and generated-image references", () => {
    const item = {
      type: "agentMessage",
      content: [
        { type: "output_text", text: "Rendered result" },
        { type: "output_image", image_url: { url: "/tmp/result.png" }, alt: "Result" },
        { type: "image", path: "/tmp/second.webp" },
      ],
    };
    expect(itemImageReferences(item)).toEqual([
      { source: "/tmp/result.png", title: "Result" },
      { source: "/tmp/second.webp", title: "second.webp" },
    ]);
    expect(renderItemImages({ type: "imageGeneration", src: "https://example.com/generated" })).toContain('data-image-src="https://example.com/generated"');
  });
});

test("code fences highlight known languages and keep markup inert", () => {
  for (const lang of ["js", "swift", "python", "unknown", ""]) {
    const html = renderAssistantMarkdown("```" + lang + "\nconst x = '<img src=x>';// comment\n```");
    expect(html).not.toContain("<img");
    expect(html.replace(/<[^>]+>/g, "")).toContain("&lt;img");
    if (lang === "unknown") expect(html).not.toContain("hljs-");
    else expect(html).toContain("hljs-");
  }
});

test('chat photos survive live and historical input formats, including old WebUI captions', () => {
  const path = '/workspace/tmp/attachment-abc123/one two.png';
  const url = 'data:image/png;base64,iVBORw0KGgo=';
  const local = {type:'localImage',path}, inline = {type:'image',url};
  const other = 'Attached file: "/workspace/tmp/attachment-abc123/doc.pdf"';
  expect(userInputParts([
    {type:'text',text:'Attached file: "' + path + '"   caption\n' + other},
    {type:'image',image_url:url}
  ])).toEqual({images:[local,inline],text:'caption\n'+other});
  expect(userInputParts([local,{type:'local_image',path},inline])).toEqual({images:[local,local,inline],text:''});
  expect(userInputParts([{type:'image',url:'javascript:alert(1)'}]).images).toEqual([]);
  expect(isImageFile({name:'photo.HEIC',type:''})).toBe(true);
  expect(isImageFile({name:'other',type:'image/jpeg'})).toBe(true);
  expect(isImageFile({name:'notes.txt',type:'text/plain'})).toBe(false);
});

test('voice handoffs display only spoken input and leave Codex context untouched', () => {
  const request = 'Check A &amp; B\nthen show &lt;input&gt;';
  const text = `<realtime_delegation>
    <input>${request}</input>
    <transcript_delta>assistant: Earlier answer
user: Previous request
assistant: Another answer</transcript_delta>
</realtime_delegation>`;
  const part = {type:'text',text};
  const expected = 'Check A & B\nthen show <input>';
  expect(userInputParts([part])).toEqual({images:[],text:expected,voice:'request'});
  expect(part.text).toBe(text);
  expect(voiceInputText(text.slice(0,100), true)).toBe(expected);
  expect(voiceInputText('<realtime_delegation><input>Check A', true)).toBe('Check A');
  const marker = 'Attached file: "/tmp/attachment-123/a.png"';
  expect(userInputParts([{type:'text',text:`<realtime_delegation><input>${marker}</input></realtime_delegation>`}]))
    .toEqual({images:[],text:marker,voice:'request'});
  const code = ['```xml', text, '```'].join('\n');
  for (const literal of [`Example: ${text}`, code, text.slice(0,100), '<input>Hello</input>']) {
    expect(userInputParts([{type:'text',text:literal}]).text).toBe(literal);
  }
});

test('voice callbacks need assistant speech after a matching last user line', () => {
  const parse = delta => userInputParts([{type:'text',text:
    `<realtime_delegation><input>继续</input><transcript_delta>${delta}</transcript_delta></realtime_delegation>`}]);
  expect(parse('assistant: 准备好了\nuser: 继续\nassistant: 测试中').voice).toBe('followup');
  expect(parse('user：继续\r\nassistant：测试中').voice).toBe('followup');
  expect(parse('user: 继续\nassistant: 已完成\nuser: 继续').voice).toBe('request');
  expect(parse('user: 其他内容\nassistant: 测试中').voice).toBe('request');
  expect(parse('user: 继续\nassistant: ').voice).toBe('request');
  expect(parse('assistant: 继续').voice).toBe('request');
  expect(userInputParts([{type:'text',text:'继续'}]).voice).toBeUndefined();
});

test('a voice tail flush shows the final exchange without the internal instruction', () => {
  const text = `<realtime_delegation>
  <source>transcript_tail_flush</source>
  <input>Internal handoff only</input>
  <transcript_delta>assistant: Checking
user： A &amp; B
next line
assistant: &lt;b&gt;done&lt;/b&gt;</transcript_delta>
</realtime_delegation>`;
  const part = {type:'text',text};
  expect(userInputParts([part])).toEqual({text:'',images:[],voice:'ended',transcript:[
    {role:'assistant',text:'Checking'}, {role:'user',text:'A & B\nnext line'}, {role:'assistant',text:'<b>done</b>'},
  ]});
  expect(voiceInputText(text.slice(0,84),true)).toBe('');
  expect(part.text).toBe(text);
  expect(userInputParts([{type:'text',text:text.replace(/<transcript_delta>.*<\/transcript_delta>/s,'')}]).transcript).toEqual([]);
  for (const literal of [text + ' example', text.replace('transcript_tail_flush','unknown'), 'example: '+text]) {
    expect(userInputParts([{type:'text',text:literal}]).text).toBe(literal);
  }
});
