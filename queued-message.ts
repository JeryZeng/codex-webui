type RPC = (method: string, params: Record<string, unknown>) => Promise<any>;

// Claim on the server so another tab or the queue's automatic dispatcher cannot
// submit the same message while the browser waits for a response.
export async function steerQueued(rpc: RPC, {threadId, queuedSubmissionId, expectedTurnId}: any) {
  if (![threadId, queuedSubmissionId, expectedTurnId].every(x => typeof x === 'string' && x))
    throw new Error('Invalid queued message');
  const {data} = await rpc('thread/queue/list', {threadId, limit:100});
  const item = data.find((entry: any) => entry.id === queuedSubmissionId);
  if (!item || !(await rpc('thread/queue/delete', {threadId, queuedSubmissionId})).deleted)
    throw new Error('This message has already left the queue.');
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
