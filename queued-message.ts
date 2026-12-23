type RPC = (method: string, params: Record<string, unknown>) => Promise<any>;

// Both recall and steer must win the same delete against other tabs and the
// automatic dispatcher before using the input. Keep raw deletes server-only.
async function claimQueued(rpc: RPC, {threadId, queuedSubmissionId}: any, editing: boolean) {
  if (![threadId, queuedSubmissionId].every(x => typeof x === 'string' && x))
    throw new Error('Invalid queued message');
  const {data} = await rpc('thread/queue/list', {threadId, limit:100});
  const item = data.find((entry: any) => entry.id === queuedSubmissionId);
  if (editing && item && !item.input?.every((part: any) =>
    (part.type === 'text' && typeof part.text === 'string') ||
    (part.type === 'localImage' && part.path) ||
    (part.type === 'image' && /^(https?:\/\/|data:image\/(avif|bmp|gif|jpeg|png|webp);base64,)/i.test(part.url))))
    throw new Error('This message contains attachments that cannot be edited here.');
  if (!item || !(await rpc('thread/queue/delete', {threadId, queuedSubmissionId})).deleted)
    throw new Error('This message has already left the queue.');
  return item;
}

export async function recallQueued(rpc: RPC, params: any) {
  const {input, clientUserMessageId} = await claimQueued(rpc, params, true);
  return {input, clientUserMessageId};
}

export async function steerQueued(rpc: RPC, {threadId, queuedSubmissionId, expectedTurnId}: any) {
  if (typeof expectedTurnId !== 'string' || !expectedTurnId) throw new Error('Invalid queued message');
  const item = await claimQueued(rpc, {threadId, queuedSubmissionId}, false);
  const {input, clientUserMessageId, responsesapiClientMetadata} = item;
  const params = {threadId, input, clientUserMessageId, responsesapiClientMetadata};
  try {
    return await rpc('turn/steer', {...params, expectedTurnId});
  } catch (error) {
    // Delivery after a disconnect or timeout is uncertain. Do not replay blindly.
    if (/timed out|exited|shutting down/i.test(String(error))) throw new Error('Check the conversation before resending.');
    try {
      await rpc('thread/queue/add', params);
    } catch {
      throw Object.assign(new Error('Could not requeue this message. Check the conversation before resending.'),
        {code:'queue_recovery_failed'});
    }
    throw new Error('Could not steer. The message was queued again.');
  }
}
