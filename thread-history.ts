type Request = (method: string, params: any) => Promise<any>;

const changed = "Conversation changed. Refresh and try again.";
const running = "Wait for the current turn to finish.";

// Count native turns, including the target. The DOM may only contain a page
// of history, and one turn can contain several user messages.
async function range(request: Request, threadId: string, turnId: string, fork: boolean) {
  let cursor: string | undefined, lastTurnId: string | undefined, count = 0;
  const seen = new Set<string>();
  do {
    const page = await request("thread/turns/list", {
      threadId, cursor, sortDirection: "desc", itemsView: "notLoaded", limit: 100,
    });
    if (!Array.isArray(page.data) || !page.data.length) break;
    for (const turn of page.data) {
      if (!turn.id || seen.has(turn.id)) throw new Error(changed);
      seen.add(turn.id);
      lastTurnId ??= turn.id;
      count++;
      if ((!fork || turn.id === turnId) && turn.status === "inProgress") throw new Error(running);
      if (turn.id === turnId) return { lastTurnId, count };
    }
    cursor = page.nextCursor;
  } while (cursor);
  throw new Error(changed);
}

export async function historyAction(request: Request, method: string, params: any) {
  const { threadId, turnId, lastTurnId, count } = params;
  if (![threadId, turnId].every(id => typeof id === "string" && id.trim())) throw new Error(changed);
  if (method === "host/thread/forkAt") {
    await range(request, threadId, turnId, true);
    // Do not forward paths, permissions or model overrides from the browser.
    const { thread } = await request("thread/fork", { threadId, lastTurnId: turnId, excludeTurns: true });
    return { thread };
  }
  if (method === "host/thread/revertPreview") return range(request, threadId, turnId, false);
  if (method !== "host/thread/revert" || !Number.isSafeInteger(count) || count < 1 ||
      typeof lastTurnId !== "string" || !lastTurnId) throw new Error(changed);

  // Only acquire a writer after confirmation. Revalidate on that owner
  // because another client may have submitted while the dialog was open.
  const { thread } = await request("thread/resume", { threadId, excludeTurns: true });
  if (thread?.id !== threadId || thread.status?.type !== "idle" || thread.canAcceptDirectInput === false)
    throw new Error(running);
  const queue = await request("thread/queue/list", { threadId, limit: 1 });
  if (!Array.isArray(queue.data) || queue.data.length || queue.nextCursor)
    throw new Error("Handle queued messages before changing history.");
  const current = await range(request, threadId, turnId, false);
  if (current.lastTurnId !== lastTurnId || current.count !== count) throw new Error(changed);
  await request("thread/revert", { threadId, beforeTurnId: turnId });
  return { threadId };
}
