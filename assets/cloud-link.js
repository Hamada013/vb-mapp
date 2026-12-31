/* VB-MAPP and the clinic's case files (decided 2026-12-10): VB-MAPP is an assessment, so its finished assessments
   go to the forms dashboard, under the child's case, as form 'vb-mapp'.
   - An account is linked to one clinic case (accounts.js link/byCloud). The therapist links it on the report page,
     or the dashboard's «تقييم جديد» opens VB-MAPP with ?case=<id> and the right account is opened (or made) by itself.
   - Finishing an assessment sends it; «حفظ في التقارير» sends every finished visit again (same ids, so nothing doubles).
   - Sections: levels as % (the dashboard draws one line per level), totals, domains, barriers rated 2+, goals, notes.
   - A save that fails waits on this device under «غير مرتبطة» on the forms dashboard (same site, same storage key).
   Needs assets/speech-cloud.js (identical copy of the speech website's) and window.VBApp from app.js. */
(() => {
  'use strict';
  const FORM = 'vb-mapp', UNLINKED = 'speech-forms-unlinked', D = window.VB_DATA, M = window.VBModel, A = window.VBAccounts;
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const get = (k, f) => { try { return JSON.parse(localStorage.getItem(k)) ?? f; } catch { return f; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* private mode */ } };
  const app = () => window.VBApp;
  const tr = (en, ar) => app()?.state().lang === 'en' ? en : ar;
  const cloud = () => window.SpeechCloud;
  const icon = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
  const I = { cloud: '<path d="M7 18h10a4 4 0 0 0 .6-8A6 6 0 0 0 6 9.5 4.3 4.3 0 0 0 7 18z"/>', link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>', x: '<path d="m6 6 12 12M18 6 6 18"/>' };
  const LEVELS = [[1, 'المستوى 1 (0–18 شهراً)'], [2, 'المستوى 2 (18–30 شهراً)'], [3, 'المستوى 3 (30–48 شهراً)']];
  const catName = c => D.arabicLabels?.[c] || D.categoryLabels?.[c]?.ar || c;
  let note = '';

  // ---- One finished visit as the dashboard's sections (always Arabic: the dashboard is Arabic) ----
  function sections(v) {
    const ms = M.allMilestones(D), out = [];
    out.push({ title: 'معلومات التقييم', items: [['رقم التقييم', v.number], ['الفاحص', v.child.tester], ['لغة التقييم', v.child.language], ['البيئة', v.child.setting], ['سبب التقييم', v.child.reason]].filter(r => r[1]).map(([label, value]) => ({ label, value })) });
    out.push({ title: 'النتائج', items: LEVELS.map(([n, label]) => {
      const st = M.stats(v, ms.filter(i => i.level === n), 'milestones');
      return st.assessed ? { label, value: `${Math.round(st.score / Math.max(1, st.available) * 100)}% · ${st.score}/${st.available}` } : null;
    }).filter(Boolean) });
    const total = type => { const st = M.stats(v, M.records(D, type), type); return st.assessed ? st : null; };
    const mt = total('milestones'), bt = total('barriers'), tt = total('transitions'), et = total('eesa');
    out.push({ title: 'الدرجات الكلية', items: [
      mt && { label: 'المعالم', value: `${mt.score}/${mt.available}` },
      bt && { label: 'العوائق (الأقل أفضل)', value: `${bt.score}/${bt.available * 4}` },
      tt && { label: 'الانتقال', value: `${tt.score}/${tt.available * 5}` },
      et && { label: 'التقليد الصوتي المبكر (EESA)', value: `${et.score}/${et.available}` }].filter(Boolean) });
    out.push({ title: 'المجالات', items: D.categories.map(c => {
      const st = M.stats(v, ms.filter(i => i.category === c), 'milestones');
      return st.assessed ? { label: catName(c), value: `${st.score}/${st.available}` } : null;
    }).filter(Boolean) });
    out.push({ title: 'العوائق البارزة (2 أو أكثر)', items: D.barriers.filter(b => M.hasScore(v, 'barriers', b) && v.scores.barriers[b.id] >= 2).map(b => ({ label: b.name?.ar || b.id, value: `الدرجة ${v.scores.barriers[b.id]}` })) });
    out.push({ title: 'الأهداف المقترحة', items: Object.values(v.goals || {}).filter(g => g.selected && g.goal).map((g, i) => ({ label: `هدف ${i + 1}`, value: g.goal })) });
    out.push({ title: 'ملاحظات', items: [['الانطباع السريري', v.clinical], ['التوصيات', v.recommendations]].filter(r => r[1]).map(([label, value]) => ({ label, value })) });
    return out.filter(s => s.items.length);
  }
  const visits = s => [...(s.history || []), s].filter(v => v.completedAt).map(v => M.normalize({ ...v, history: [], baselineId: '' }));
  const details = (v, child) => ({ form: FORM, title: 'VB-MAPP', date: v.date, examiner: v.child.tester || '', child, sections: sections(v), assessmentId: `${FORM}-${v.assessmentId}` });

  // ---- Sending ----
  async function send() {
    const a = app(), s = a?.state(), acc = A.read().children.find(c => c.id === a?.account());
    if (!s || !acc?.cloudId || !cloud()) return;
    const list = visits(s);
    if (!list.length) return say(tr('Nothing to send yet: finish the assessment first.', 'لا شيء للإرسال بعد: أنهِ التقييم أولاً.'));
    say(tr('Saving to reports…', 'جارٍ الحفظ في التقارير…'));
    try {
      if (!(await cloud().user())) await cloud().signIn();
      for (const v of list) await cloud().saveAssessment(details(v, { id: acc.cloudId, name: acc.name }));
      put(UNLINKED, get(UNLINKED, []).filter(x => !String(x.id).startsWith(`${FORM}-`) || !list.some(v => x.id === `${FORM}-${v.assessmentId}`)));
      say(tr(`Saved to the case file (${list.length}).`, `حُفظ في ملف الحالة (${list.length} ${list.length === 1 ? 'تقييم' : 'تقييمات'}).`));
    } catch (error) {
      const kept = get(UNLINKED, []).filter(x => !list.some(v => x.id === `${FORM}-${v.assessmentId}`));
      for (const v of list) kept.push({ id: `${FORM}-${v.assessmentId}`, kept: new Date().toISOString(), details: { ...details(v, { name: acc.name, birth: v.child.dob || undefined }), assessmentId: undefined } });
      put(UNLINKED, kept);
      say(`${cloud().explain?.(error) || tr('Could not save.', 'تعذّر الحفظ.')} ${tr('Kept on this device until it can be attached on the forms dashboard.', 'حُفظ على هذا الجهاز في «غير مرتبطة» بلوحة النماذج.')}`);
    }
  }
  function say(text) { note = text; const n = document.getElementById('cloudNote'); if (n) n.textContent = text; }

  // ---- Only the clinic's own devices see the case-file panel (30/12/2026) ----
  // Colleagues use the same public link for their own children: their assessments stay on their device, and a Google
  // sign-in of theirs would be refused by the database anyway. A device belongs to the clinic when it is in therapist
  // mode in the apps, when it opened a case from the clinic board, or when the clinic account listed the cases here.
  const CLINIC = 'vbmapp-clinic-device-v1';
  const ours = acc => !!acc?.cloudId || !!get(CLINIC) || get('speech-entry-v1')?.mode === 'therapist' || get('speech-sync-state-v1')?.mode === 'owner';
  async function clinicCases() {
    try { const list = await cloud().children(); put(CLINIC, true); return list; }
    catch (error) {
      if (!String(error?.code || '').includes('permission-denied')) throw error;
      await cloud().signOut().catch(() => {});
      throw Object.assign(Error(tr('This sign-in is only for SLP. Ahmad Ghanem’s clinic. Your assessments stay saved on this device.', 'هذا الدخول لعيادة اختصاصي الكلام واللغة أحمد غانم فقط. تقييماتك محفوظة على هذا الجهاز.')), { own: true });
    }
  }
  const reason = error => error?.own ? error.message : cloud()?.explain?.(error) || String(error?.message || error);

  // ---- The panel on the report page ----
  function panel() {
    const a = app(), acc = a && A.read().children.find(c => c.id === a.account());
    if (!acc || !ours(acc) || get('speech-entry-v1')?.mode === 'specialist') return ''; // a colleague's device saves by itself, with no cloud button
    const linked = acc.cloudId;
    return `<section class="panel cloud-link" aria-labelledby="cloudTitle"><div class="cloud-link-head">
      <span class="cloud-link-icon">${icon(I.cloud)}</span>
      <div><h3 id="cloudTitle">${tr('Case file', 'ملف الحالة')}</h3><p>${linked ? tr('Finished assessments are saved to the clinic case file.', 'التقييمات المنتهية تُحفظ في ملف الحالة في التقارير.') : tr('Not linked to a clinic case yet.', 'غير مرتبط بحالة في التقارير بعد.')}</p></div>
      <div class="cloud-link-actions">${linked
        ? `<button type="button" class="primary" data-cloud-send>${tr('Save to reports', 'حفظ في التقارير')}</button><button type="button" data-cloud-pick>${tr('Change case', 'تغيير الحالة')}</button>`
        : `<button type="button" class="primary" data-cloud-pick>${tr('Link to a case', 'ربط بحالة')}</button>`}</div></div>
      <p id="cloudNote" class="cloud-link-note" role="status" aria-live="polite">${esc(note)}</p></section>`;
  }

  // ---- Choosing the clinic case ----
  let cases = [];
  function dialog() {
    let d = document.getElementById('cloudDialog');
    if (d) return d;
    d = document.createElement('dialog'); d.id = 'cloudDialog'; d.className = 'cloud-dialog'; d.setAttribute('aria-labelledby', 'cloudDialogTitle');
    document.body.append(d);
    d.addEventListener('click', e => { if (e.target === d) d.close(); });
    return d;
  }
  async function pick() {
    const d = dialog();
    d.innerHTML = `<div class="dialog-header"><h2 id="cloudDialogTitle">${tr('Link to a case', 'ربط بحالة')}</h2><button type="button" class="iep-icon" data-cloud-close aria-label="${tr('Close', 'إغلاق')}">${icon(I.x)}</button></div>
      <label for="cloudSearch">${tr('Name or number', 'الاسم أو الرقم')}</label><input id="cloudSearch" type="search" autocomplete="off">
      <p class="muted" id="cloudPickNote" role="status">${tr('Loading…', 'جارٍ التحميل…')}</p><div class="cloud-cases" id="cloudCases"></div>`;
    d.showModal?.() ?? d.setAttribute('open', '');
    d.querySelector('#cloudSearch').addEventListener('input', list);
    try {
      if (!cloud()) throw Error(tr('The clinic connection did not load.', 'لم يتم تحميل الاتصال بالعيادة.'));
      if (!(await cloud().user())) {
        d.querySelector('#cloudPickNote').innerHTML = `${tr('Sign in with the clinic account first.', 'سجّل الدخول بحساب العيادة أولاً.')} <button type="button" data-cloud-signin>${tr('Sign in', 'تسجيل الدخول')}</button>`;
        return;
      }
      cases = await clinicCases(); list();
    } catch (error) { d.querySelector('#cloudPickNote').textContent = reason(error); }
  }
  function list() {
    const d = dialog(), q = (cloud()?.normalizeName || (x => String(x).trim().toLowerCase()))(d.querySelector('#cloudSearch').value), digits = d.querySelector('#cloudSearch').value.replace(/\D/g, '');
    const acc = A.read().children.find(c => c.id === app()?.account());
    const rows = cases.filter(c => !q || cloud().normalizeName(c.name).includes(q) || (digits && String(c.code || '').includes(digits))).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar'));
    d.querySelector('#cloudPickNote').textContent = rows.length ? '' : tr('No case found. Cases are added on the reports page.', 'لا توجد حالة بهذا الاسم. تُضاف الحالات من صفحة التقارير.');
    d.querySelector('#cloudCases').innerHTML = rows.map(c => `<button type="button" class="cloud-case" data-cloud-case="${esc(c.id)}" aria-pressed="${acc?.cloudId === c.id}"><strong dir="auto">${esc(c.name)}</strong><bdi dir="ltr">${esc(cloud().formatCode?.(c.code) || c.code || '')}</bdi></button>`).join('');
  }
  async function choose(id) {
    const acc = A.read().children.find(c => c.id === app()?.account()), other = A.byCloud(id);
    if (!acc) return;
    if (other && other.id !== acc.id) A.link(other.id, '');
    A.link(acc.id, id); dialog().close(); app().render();
    await send(); document.querySelector('[data-cloud-send]')?.focus();
  }

  // ---- ?case=<id> from the forms dashboard: open (or make) that child's account ----
  async function fromDashboard() {
    const params = new URLSearchParams(location.search), id = params.get('case');
    if (!id || !cloud()) return;
    const done = () => { params.delete('case'); history.replaceState(history.state, '', location.pathname + (params.toString() ? '?' + params : '') + location.hash); };
    const linked = A.byCloud(id);
    if (linked) { done(); if (A.read().active !== linked.id) { A.select(linked.id); location.reload(); } return; }
    const banner = document.createElement('div'); banner.className = 'cloud-banner'; banner.setAttribute('role', 'status');
    document.querySelector('#main')?.before(banner);
    // On a device with no account yet, the «add a child» window would cover the sign-in button; it comes back if the case does not open.
    const adding = document.getElementById('accountDialog'), covered = !!adding?.open; if (covered) adding.close();
    const show = html => { banner.innerHTML = html; }, stop = html => { show(html); if (covered && !adding.open) adding.showModal(); };
    show(tr('Opening the case…', 'جارٍ فتح الحالة…'));
    cloud().onUser(async user => {
      if (!user) { show(`${tr('Sign in with the clinic account to open this case.', 'سجّل الدخول بحساب العيادة لفتح هذه الحالة.')} <button type="button" class="primary" data-cloud-signin>${tr('Sign in', 'تسجيل الدخول')}</button>`); return; }
      try {
        const c = (await clinicCases()).find(x => x.id === id);
        if (!c) { done(); stop(tr('This case is not on the reports page.', 'هذه الحالة غير موجودة في صفحة التقارير.')); return; }
        const norm = cloud().normalizeName, same = A.read().children.find(x => !x.cloudId && norm(x.name) === norm(c.name));
        let acc = same;
        if (!acc) { const w = M.blank(); w.child.name = c.name; w.child.dob = c.birth || ''; w.child.gender = ['male', 'female'].includes(c.gender) ? c.gender : ''; acc = A.add(c.name, w); }
        A.link(acc.id, id); A.select(acc.id); done(); location.reload();
      } catch (error) { stop(esc(reason(error))); }
    });
  }

  document.addEventListener('click', e => {
    const b = e.target.closest('[data-cloud-send],[data-cloud-pick],[data-cloud-case],[data-cloud-close],[data-cloud-signin]');
    if (!b) return;
    if ('cloudSend' in b.dataset) send();
    else if ('cloudPick' in b.dataset) pick();
    else if (b.dataset.cloudCase) choose(b.dataset.cloudCase);
    else if ('cloudClose' in b.dataset) dialog().close();
    else if ('cloudSignin' in b.dataset) cloud().signIn().then(() => document.getElementById('cloudDialog')?.open && pick()).catch(() => {});
  });
  window.VBCloud = { panel, send, sections, finished: () => send() };
  addEventListener('DOMContentLoaded', () => setTimeout(fromDashboard)); // after account-ui.js opened its window, if it does
  app()?.render(); // app.js drew the page before this file loaded; draw again so the report shows the panel
})();
