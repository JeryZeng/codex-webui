// Commands implemented by this client. Keep terminal-only commands out of the picker.
const catalog = [
  ['new', 'New chat', 'Start a new chat in this project', 'plus'],
  ['resume', 'Search chats', 'Resume a saved chat', 'search'],
  ['model', 'Model', 'Choose model and reasoning effort', 'wrench'],
  ['plan', 'Plan mode', 'Toggle plan mode', 'list'],
  ['permissions', 'Permissions', 'Choose what Codex can do', 'shield'],
  ['mention', 'Mention a file', 'Search the current project', 'file'],
  ['status', 'Status', 'Show model, permissions and context usage', 'info'],
  ['rename', 'Rename chat', 'Set a new name for this chat', 'pencil', true],
  ['fork', 'Fork chat', 'Continue in a separate copy of this chat', 'messageSquare', true],
  ['compact', 'Compact', "Compact this task's context", 'list', true],
  ['copy', 'Copy reply', 'Copy the last assistant response', 'messageSquare', true],
  ['diff', 'Changes', 'Show the changes recorded in this chat', 'fileDiff', true],
  ['pwd', 'Working directory', 'Show the current working directory', 'folderOpen'],
  ['ps', 'Background terminals', 'List running terminals for this chat', 'terminal', true],
  ['skills', 'Skills', 'Choose a skill for your next message', 'list'],
  ['mcp', 'MCP', 'List MCP servers and tools', 'wrench'],
  ['config', 'Settings', 'Open WebUI settings', 'wrench'],
  ['project', 'Project', 'Choose project for new tasks', 'folderOpen'],
  ['reasoning', 'Reasoning', 'Choose reasoning effort', 'wrench'],
  ['init', 'Init', 'Prepare an AGENTS.md request for review', 'file'],
].map(([id,title,description,icon,requiresThread])=>({id,title,description,icon,requiresThread}));

export function commandSuggestions(query, active) {
  const term=query.toLowerCase();
  const matches=catalog.filter(item=>(!item.requiresThread || active) &&
    (item.id.includes(term) || item.title.toLowerCase().includes(term)));
  return matches.sort((a,b)=>Number(b.id.startsWith(term))-Number(a.id.startsWith(term)));
}

// A tap on Send has no keydown and can arrive with the suggestion menu closed.
// Never interpret a partial match, path, or ordinary sentence as a command.
export function submittedCommand(text) {
  const match=text.trim().match(/^[/／]([a-z]+)$/i);
  if(!match)return null;
  const name=match[1].toLowerCase();
  return catalog.find(item=>item.id===name) || null;
}

export function collaborationSettings(enabled,model,effort) {
  return {mode:enabled?'plan':'default', settings:{model,reasoning_effort:effort,developer_instructions:null}};
}
