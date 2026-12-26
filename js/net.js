/* Paramparik Life — is our store reachable?

     await PL.net.reach(ms)     asks the store's health address:
                                  'ok'      it is well
                                  'down'    502/503/504: it is down for a while, or being worked on
                                  'error'   500: something unexpected went wrong inside it
                                  'unset'   this copy of the shop was never given a database
                                  ''        no answer: the connection, not the store
     PL.net.watch(fn, opts)     calls fn(how) once, when the store answers again; returns a function that stops watching.
                                  opts.each(how) hears every check; opts.well waits for 'ok', not just any answer
     PL.net.pill(text, opts)    the small strip under the header: { ok, stay }; pill('') removes it

   The browser's online/offline events only say when to look. The answer is always the store's own. */
(function (PL) {
  async function reach(ms = 5000) {
    try { const d = await PL.api.health(ms); return d && d.ok === true ? 'ok' : ''; } // a Wi-Fi sign-in page also answers, but not like this
    catch (e) { return e.status < 500 || !e.status ? '' : e.data && e.data.dbConfigured === false ? 'unset' : [502, 503, 504].includes(e.status) ? 'down' : 'error'; }
  }

  const GAPS = [2500, 3500, 5000, 8000, 12000, 20000];
  function watch(fn, o = {}) {
    let turn = 0, timer = 0, busy = false, over = false;
    const stop = () => { over = true; clearTimeout(timer); removeEventListener('online', now); document.removeEventListener('visibilitychange', now); };
    const plan = () => { clearTimeout(timer); if (!over) timer = setTimeout(look, GAPS[Math.min(turn++, GAPS.length - 1)]); };
    async function look() {
      if (over || busy) return;
      if (document.hidden) return plan();
      busy = true; const how = await reach(); busy = false;
      if (over) return;
      if (o.each) o.each(how); if (over) return;
      if (how && (!o.well || how === 'ok' || how === 'unset')) { stop(); fn(how); } else plan();
    }
    const now = () => { if (document.hidden) return; turn = 0; clearTimeout(timer); timer = setTimeout(look, 250); };
    addEventListener('online', now); document.addEventListener('visibilitychange', now); plan();
    return stop;
  }

  let el = null, hide = 0;
  function pill(text, o = {}) {
    if (!el) { if (!text) return; el = document.createElement('div'); el.className = 'netpill'; el.setAttribute('role', 'status'); el.innerHTML = '<i></i><span></span>'; document.body.append(el); void el.offsetWidth; }
    clearTimeout(hide); const on = Boolean(text); const hdr = document.getElementById('hdr');
    if (on && hdr) el.style.top = Math.max(12, hdr.getBoundingClientRect().bottom + 10) + 'px';
    if (on) { el.lastChild.textContent = text; el.classList.toggle('is-ok', Boolean(o.ok)); }
    el.classList.toggle('is-on', on); document.body.classList.toggle('has-netpill', on);
    if (on && !o.stay) hide = setTimeout(() => pill(''), o.ms || 3200);
  }

  PL.net = { reach, watch, pill };
})(window.PL);
