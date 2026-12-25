// Build from text nodes only. Never store answers in a draft, URL or localStorage.
export function questionForm(questions, t, respond) {
  const form = document.createElement('form');
  form.className = 'question-card';
  form.autocomplete = 'off';
  const readers = questions.map((q, index) => {
    const field = document.createElement('fieldset');
    const legend = document.createElement('legend');
    legend.textContent = q.header || t('Waiting for your answer');
    const prompt = document.createElement('p');
    prompt.textContent = q.question;
    field.append(legend, prompt);
    form.append(field);
    const options = q.options || [];
    let custom, other;
    function option(label, description) {
      const row = document.createElement('label');
      const radio = document.createElement('input');
      radio.type = 'radio';
      radio.name = 'answer-' + index;
      radio.value = label;
      radio.required = true;
      radio.onchange = () => {
        if (!custom) return;
        custom.hidden = custom.disabled = !other.checked;
        if (other.checked) custom.focus();
      };
      const text = document.createElement('span');
      text.textContent = label;
      if (description) {
        const detail = document.createElement('small');
        detail.textContent = description;
        text.append(detail);
      }
      row.append(radio, text);
      field.append(row);
      return radio;
    }
    for (const [i, choice] of options.entries()) {
      option(choice.label, choice.description).defaultChecked = i === 0;
    }
    if (q.isOther || !options.length) {
      if (options.length) other = option(t('Other answer'));
      custom = document.createElement(q.isSecret ? 'input' : 'textarea');
      if (q.isSecret) custom.type = 'password';
      else custom.rows = 3;
      custom.autocomplete = 'off';
      custom.placeholder = t('Type your answer');
      custom.setAttribute('aria-label', q.question);
      custom.disabled = custom.hidden = !!other;
      custom.required = true;
      custom.oninput = () => custom.setCustomValidity('');
      field.append(custom);
    }
    return () => {
      const value = !options.length || other?.checked ? custom.value : field.querySelector('input:checked').value;
      if (!value.trim()) {
        custom?.setCustomValidity(t('Type your answer'));
        custom?.reportValidity();
        return null;
      }
      return [q.id, {answers: [value]}];
    };
  });
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = t('Submit answers');
  form.append(submit);
  form.onsubmit = async event => {
    event.preventDefault();
    if (submit.disabled) return;
    const entries = readers.map(read => read());
    if (entries.includes(null)) return;
    submit.disabled = true;
    try { await respond({answers: Object.fromEntries(entries)}); }
    finally { submit.disabled = false; }
  };
  return form;
}

// Codex can also ask non-blocking questions as agent messages. Their replies
// arrive as user text, sometimes followed by an ordinary user message.
export function parseQuestionReply(text) {
  const match = /^\s*<send_user_message_question_reply>\s*([\s\S]*?)\s*<\/send_user_message_question_reply>/.exec(text);
  if (!match) return null;
  try {
    const rows = JSON.parse(match[1]);
    if (!Array.isArray(rows) || !rows.length || !rows.every(row =>
      typeof row?.question === 'string' && typeof row.answer === 'string' && typeof row.questionItemId === 'string')) return null;
    return { rows, followup: text.slice(match[0].length).trimStart() };
  } catch { return null; }
}

export function renderQuestionReply(node, reply, answered, messageId) {
  node.replaceChildren();
  for (const row of reply.rows) {
    const prior = answered.get(row.questionItemId);
    if (prior && prior.id !== messageId && prior.answer === row.answer) continue;
    answered.set(row.questionItemId, {id:messageId,answer:row.answer});
    const pair = document.createElement('div');
    pair.className = 'question-reply';
    const question = document.createElement('small');
    question.textContent = row.question;
    const answer = document.createElement('strong');
    answer.textContent = row.answer;
    pair.append(question, answer);
    node.append(pair);
  }
  if (reply.followup) node.append(document.createTextNode(reply.followup));
  node.closest('.user-turn').hidden = !node.childNodes.length;
}

export function asyncQuestions(item) {
  if (item.delivery !== 'async' || !Array.isArray(item.questions) || !item.questions.length) return null;
  return item.questions.map((q,i) => ({
    id: JSON.stringify(['request_user_input_async',item.id,i]),
    question: q.title, isOther:true,
    options: (q.options || []).map(label => ({label}))
  }));
}

export function formatQuestionReply(questions, result) {
  const rows = questions.map(q => ({
    answer: result.answers[q.id].answers[0], question:q.question, questionItemId:q.id
  }));
  return '<send_user_message_question_reply>\n'+JSON.stringify(rows).replaceAll('<','\\u003c')+'\n</send_user_message_question_reply>';
}
