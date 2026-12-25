// Each poller owns its base. Keep a separate array because the sidebar sorts
// and updates its working copy. A missing revision means an older server.
export function listPoller() {
  let current, sequence = 0;
  return async fetchPage => {
    const base = current, ticket = ++sequence;
    let page = await fetchPage(base?.revision ?? '');
    if (page?.listBase !== undefined) {
      const valid = base && page.listBase === base.revision && (page.data === null ||
        (Array.isArray(page.data) && page.data.every(row => typeof row === 'object' && row !== null ||
          Number.isInteger(row) && row >= 0 && row < base.rows.length)));
      if (!valid) page = await fetchPage('');
      else page = {...page, data:page.data === null ? base.rows :
        page.data.map(row => typeof row === 'number' ? base.rows[row] : row)};
    }
    if (!Array.isArray(page?.data)) throw Error('Invalid thread list');
    if (ticket === sequence) current = page.listRevision ? {revision:page.listRevision,rows:page.data} : null;
    return {...page, data:page.data.map(row => ({...row}))};
  };
}
