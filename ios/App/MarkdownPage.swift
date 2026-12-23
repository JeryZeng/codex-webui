import SwiftUI

struct MarkdownPage: View {
    let source: String
    private struct Block {
        var text: String
        var code = false
        var level = 0
    }

    private var blocks: [Block] {
        var blocks = [Block]()
        var code = false
        var lines: [String] = []
        func flush() {
            if !lines.isEmpty { blocks.append(Block(text: lines.joined(separator: "\n"), code: code)); lines = [] }
        }
        for line in source.components(separatedBy: .newlines) {
            if line.hasPrefix("```") { flush(); code.toggle(); continue }
            if code { lines.append(line); continue }
            if line.isEmpty { flush(); continue }
            let n = line.prefix(while: { $0 == "#" }).count
            if (1...6).contains(n), line.dropFirst(n).first == " " {
                flush()
                blocks.append(Block(text: String(line.dropFirst(n+1)), level: n))
            } else if line.hasPrefix("- ") || line.hasPrefix("* ") {
                lines.append("• " + line.dropFirst(2))
            } else { lines.append(line) }
        }
        flush()
        return blocks
    }

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 14) {
                ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                    if block.code {
                        Text(verbatim: block.text).font(.system(.footnote, design: .monospaced))
                            .padding(12).frame(maxWidth: .infinity, alignment: .leading)
                            .background(.quaternary, in: .rect(cornerRadius: 10))
                    } else {
                        let parsed = try? AttributedString(markdown: block.text, options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))
                        Text(parsed ?? AttributedString(block.text))
                            .font(block.level == 0 ? .body : block.level == 1 ? .title.bold() : .title3.bold())
                    }
                }
            }.padding(18).textSelection(.enabled)
        }
    }
}
