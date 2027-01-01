/* The clinic's online database (Firebase project speech-clinic), for the therapist's own pages: the reports page
 * (tools/accounts) and the assessment forms on the speech website. Identical copies live in both places.
 * The therapist signs in once with their Google account; the database rules let only that account read and change
 * everything (devices that joined the clinic get their own, narrower access). Nothing else on the site uses it.
 *
 *   await SpeechCloud.signIn()                  Google sign-in (a window opens once; the site remembers it)
 *   SpeechCloud.onUser(user => …)               called with the signed-in user or null
 *   await SpeechCloud.children()                every child: { id, name, birth, gender, code, apps, created, updated }
 *   await SpeechCloud.assessments(childId)      the child's saved assessments
 *   await SpeechCloud.saveAssessment(details)   saves a finished form under the right child (see below)
 *
 * Specialists (2026-12-31): on a colleague's device (their link opened the portal apps/pro/, which keeps their details in
 * speech-entry-v1) the same calls work without Google: user() is the specialist, children() lists only the children they
 * added, and an assessment is saved only when the owner switched it on for them. Children are added in the portal only.
 * The owner's own calls never mix the specialists' children in: everyChild() gives both.
 *
 * Children: each has a random document id and a 6-digit code (e.g. 482-913, the last digit checks the others),
 * the number parents will type. Firebase's web settings are not secret; access is decided by the database rules. */
((root) => {
    'use strict';
    const VERSION = '13.4.0', BASE = `https://www.gstatic.com/firebasejs/${VERSION}/`;
    const CONFIG = {
        apiKey: 'AIzaSyCkKI0KqGy6EeJRkRsR2T71VvT5waraDeY',
        authDomain: 'speech-clinic.firebaseapp.com',
        projectId: 'speech-clinic',
        storageBucket: 'speech-clinic.firebasestorage.app',
        messagingSenderId: '81493283329',
        appId: '1:81493283329:web:eaefcee2183ca173342600'
    };
    let loading = null;
    // Loads Firebase only when a page first needs it.
    function load() {
        return loading ||= (async () => {
            const [app, auth, store] = await Promise.all(['firebase-app.js', 'firebase-auth.js', 'firebase-firestore.js'].map(file => import(BASE + file)));
            const firebase = app.getApps().length ? app.getApp() : app.initializeApp(CONFIG);
            return { auth, store, a: auth.getAuth(firebase), db: store.getFirestore(firebase) };
        })().catch(error => { loading = null; throw error; });
    }
    // ---- A specialist's device ----
    const pro = () => { try { const entry = JSON.parse(localStorage.getItem('speech-entry-v1')); return entry?.mode === 'specialist' && !entry.specialist?.refused ? entry.specialist : null; } catch { return null; } };
    // The person using this page: the owner (Google), a specialist (their device's own quiet sign-in), or nobody.
    const person = user => !user ? null : !user.isAnonymous ? user : pro() ? { uid: user.uid, email: '', displayName: pro().name, isAnonymous: false, specialist: pro().id } : null;
    /** The specialist whose device this is, or null on the owner's own devices. */
    async function specialist() { const { a } = await load(); await a.authStateReady?.(); return a.currentUser?.isAnonymous ? pro() : null; }
    const listeners = new Set();
    let current;
    async function watch() {
        const { auth, a } = await load();
        auth.onAuthStateChanged(a, user => { current = person(user); listeners.forEach(fn => fn(current)); });
    }
    function onUser(fn) { listeners.add(fn); if (current !== undefined) fn(current); watch().catch(() => fn(null)); return () => listeners.delete(fn); }
    async function signIn() {
        const { auth, a } = await load(), provider = new auth.GoogleAuthProvider();
        if (await specialist()) return person(a.currentUser);
        provider.setCustomParameters({ prompt: 'select_account' });
        try { return (await auth.signInWithPopup(a, provider)).user; }
        catch (error) {
            if (/popup-blocked|operation-not-supported/.test(error?.code || '')) { await auth.signInWithRedirect(a, provider); return null; }
            throw error;
        }
    }
    async function signOut() { const { auth, a } = await load(); await auth.signOut(a); }
    async function user() { const { a } = await load(); await a.authStateReady?.(); return person(a.currentUser); }
    // A friendly message for the errors a therapist can meet.
    function explain(error) {
        const code = String(error?.code || '');
        if (pro() && (code === 'pro-form' || code.includes('permission-denied'))) return 'هذا التقييم غير مفتوح لكم الآن. يفتحه اختصاصي الكلام واللغة أحمد غانم من لوحته.';
        if (pro() && code === 'no-child') return 'هذا الطفل غير موجود في بوابتكم. أضيفوه في البوابة أولاً.';
        if (code === 'no-child') return 'هذا الطفل غير موجود في صفحة التقارير. أضفه أولاً بزر + في صفحة التقارير، ثم احفظ بالاسم نفسه.';
        if (code.includes('permission-denied')) return 'هذا الحساب ليس حساب العيادة. سجّل الدخول بحساب Google الخاص بالعيادة.';
        if (code.includes('popup-closed')) return 'أُغلقت نافذة تسجيل الدخول.';
        if (code.includes('unavailable') || code.includes('network')) return 'لا يوجد اتصال بالإنترنت. أعد المحاولة عند الاتصال.';
        if (code.includes('unauthorized-domain')) return 'هذا العنوان غير مسموح في إعدادات Firebase (Authorized domains).';
        return 'تعذّر الاتصال بقاعدة البيانات. أعد المحاولة.';
    }

    // ---- Children ----
    const normalizeName = name => String(name || '').normalize('NFKC').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
    // Six digits: five random ones and a check digit, so a mistyped number is noticed.
    const checkDigit = five => String([...five].reduce((sum, digit, index) => sum + Number(digit) * (index % 2 ? 3 : 1), 0) * 7 % 10);
    const validCode = code => /^\d{6}$/.test(code = String(code).replace(/\D/g, '')) && checkDigit(code.slice(0, 5)) === code[5];
    const formatCode = code => String(code).replace(/\D/g, '').replace(/^(\d{3})(\d{3})$/, '$1-$2');
    function newCode(taken) {
        for (;;) {
            const five = Array.from(crypto.getRandomValues(new Uint8Array(5)), byte => byte % 10).join(''), code = five + checkDigit(five);
            if (!taken.has(code)) return code;
        }
    }
    async function everyChild() {
        const { store, db } = await load(), who = await specialist(), all = store.collection(db, 'children');
        const snap = await store.getDocs(who ? store.query(all, store.where('specialist', '==', who.id)) : all);
        return snap.docs.map(entry => ({ id: entry.id, ...entry.data() })).filter(child => !child.removed);
    }
    async function children() { const who = await specialist(); return (await everyChild()).filter(child => who || !child.specialist); }
    async function assessments(childId) {
        const { store, db } = await load();
        const snap = await store.getDocs(store.collection(db, 'children', childId, 'assessments'));
        return snap.docs.map(entry => ({ id: entry.id, ...entry.data() })).sort((a, b) => String(a.date || a.created).localeCompare(String(b.date || b.created)));
    }
    /** Finds the child a form belongs to: the remembered child id, else one with the same name (and birth date when both
     *  are known), else a new child with a new code. Returns { child, created }. */
    async function childFor({ id, name, birth, gender }, create = true) {
        const { store, db } = await load(), list = await children();
        let child = id && list.find(entry => entry.id === id);
        if (!child) {
            const same = list.filter(entry => normalizeName(entry.name) === normalizeName(name) && (!birth || !entry.birth || entry.birth === birth));
            child = same.find(entry => birth && entry.birth === birth) || same.sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))[0];
        }
        const now = new Date().toISOString();
        if (child) {
            const changes = { updated: now, ...(birth && !child.birth ? { birth } : {}), ...(gender && !child.gender ? { gender } : {}) };
            await store.setDoc(store.doc(db, 'children', child.id), changes, { merge: true });
            return { child: { ...child, ...changes }, created: false };
        }
        // Children are added only on the reports page (+); forms never create them (decided 2026-11-26).
        if (!create || await specialist()) throw Object.assign(Error('no child'), { code: 'no-child' });
        const ref = store.doc(store.collection(db, 'children')), code = newCode(new Set(list.map(entry => entry.code)));
        const fresh = { name: String(name).trim(), code, apps: [], created: now, updated: now, ...(birth ? { birth } : {}), ...(gender ? { gender } : {}) };
        await store.setDoc(ref, fresh);
        return { child: { id: ref.id, ...fresh }, created: true };
    }
    /** Saves one finished assessment. details: { form, title, date, examiner, child: { id?, name, birth?, gender? },
     *  sections: [{ title, items: [{ label, value }] }], assessmentId? }. Saving again with the same assessmentId
     *  replaces that assessment. Returns { child, created, assessmentId }. */
    async function saveAssessment(details) {
        if (!String(details.child?.name || '').trim()) throw Object.assign(Error('name'), { code: 'name' });
        const { store, db } = await load(), who = await specialist();
        if (who && !(who.assess && (who.forms || []).includes(details.form))) throw Object.assign(Error('not open'), { code: 'pro-form' });
        // A specialist's report carries the specialist's name.
        if (who && (!details.examiner || /ghanem|غانم/i.test(details.examiner))) details = { ...details, examiner: who.name };
        // Forms attach the assessment to a child already on the reports page; they never add children or apps.
        const { child, created } = await childFor(details.child, false);
        const ref = details.assessmentId ? store.doc(db, 'children', child.id, 'assessments', details.assessmentId) : store.doc(store.collection(db, 'children', child.id, 'assessments'));
        const sections = (details.sections || []).map(section => ({ title: String(section.title || ''), items: (section.items || []).map(item => ({ label: String(item.label || ''), value: String(item.value ?? '') })) }));
        await store.setDoc(ref, { form: details.form, title: details.title, date: details.date || null, examiner: details.examiner || '', sections, saved: new Date().toISOString() });
        return { child, created, assessmentId: ref.id };
    }
    // ---- Managing children and devices (reports page) ----
    /** A new child in the database (from a board that has none yet), with a new code. */
    async function createChild({ name, birth, gender }) { return (await childFor({ name, birth, gender })).child; }
    /** Which apps the child has: the apps on linked devices then offer the child in «أطفال من العيادة». */
    async function setApps(childId, apps, locked) { const { store, db } = await load(); await store.setDoc(store.doc(db, 'children', childId), { apps: [...new Set(apps)], ...(locked ? { locked: [...new Set(locked)] } : {}), updated: new Date().toISOString() }, { merge: true }); }
    /** Boy or girl ('male' | 'female'): the apps speak to the child with the right words. */
    async function setGender(childId, gender) { const { store, db } = await load(); await store.setDoc(store.doc(db, 'children', childId), { gender, updated: new Date().toISOString() }, { merge: true }); }
    /** The child's account card: { gender, birth: 'YYYY-MM-DD' | '', group: 'child' | 'teen' | 'adult' | '' (from the age) }. Every app reads them. */
    async function setProfile(childId, profile) { const { store, db } = await load(); await store.setDoc(store.doc(db, 'children', childId), { ...Object.fromEntries(['gender', 'birth', 'group'].filter(key => key in profile).map(key => [key, String(profile[key] || '')])), updated: new Date().toISOString() }, { merge: true }); }
    async function rename(childId, name) { const { store, db } = await load(); await store.setDoc(store.doc(db, 'children', childId), { name: String(name).trim(), updated: new Date().toISOString() }, { merge: true }); }
    /** Progress the apps sent: one entry per app and device, with the app's saved child record. */
    async function records(childId) {
        const { store, db } = await load();
        return (await store.getDocs(store.collection(db, 'children', childId, 'records'))).docs.map(entry => {
            const value = entry.data(); let child = null; try { child = JSON.parse(value.data); } catch {}
            return { id: entry.id, ...value, child };
        }).filter(entry => entry.child);
    }
    async function removeAssessment(childId, assessmentId) { const { store, db } = await load(); await store.deleteDoc(store.doc(db, 'children', childId, 'assessments', assessmentId)); }
    // ---- Deleting for good (2027-01-02) ----
    // First a marker without a name, joinCodes/gone-<id>: the family's phone, the specialist's device and the owner's other
    // devices read it, say that the account is closed and remove the child from their own storage. Nobody can list it, and it
    // ends after 13 months. Then every link and device of the child: from that moment the database refuses anything they
    // send. Only then the progress, the assessments and the child, and a last look for what arrived in between.
    const time = value => value?.toDate ? value.toDate().getTime() : value?.seconds ? value.seconds * 1000 : Date.parse(value);
    async function markGone(store, db, id) { await store.setDoc(store.doc(db, 'joinCodes', `gone-${id}`), { all: false, children: [], role: 'gone', created: new Date().toISOString(), expires: new Date(Date.now() + 395 * 864e5) }); }
    /** Deletes the tickets and devices that match, and the markers that ended. */
    async function closeLinks(store, db, match) {
        const [tickets, phones] = await Promise.all(['joinCodes', 'devices'].map(async part => (await store.getDocs(store.collection(db, part))).docs));
        await Promise.all(tickets.filter(entry => { const t = entry.data(); return t.role === 'gone' ? time(t.expires) < Date.now() : match(t); }).map(entry => store.deleteDoc(entry.ref)));
        await Promise.all(phones.filter(entry => match(entry.data())).map(entry => store.deleteDoc(entry.ref)));
    }
    async function emptyChild(store, db, childId) {
        const parts = await Promise.all(['records', 'assessments'].map(async part => (await store.getDocs(store.collection(db, 'children', childId, part))).docs)), all = parts.flat();
        await Promise.all(all.map(entry => store.deleteDoc(entry.ref))); return all.length;
    }
    /** Deletes a child from the database with everything saved under them. gone: false when the child was merged into
     *  another case: the devices then keep what they have. */
    async function removeChild(childId, { gone = true, links = true } = {}) {
        const { store, db } = await load();
        if (gone) await markGone(store, db, childId);
        if (links) await closeLinks(store, db, t => !t.all && (t.children || []).length === 1 && t.children[0] === childId);
        await emptyChild(store, db, childId);
        await store.deleteDoc(store.doc(db, 'children', childId));
        // What was already on its way when the links closed.
        for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 400)); if (!await emptyChild(store, db, childId)) break; }
    }
    // Join codes: 8 letters and digits without look-alikes (no 0/O, 1/I/L), valid for 7 days.
    const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
    async function makeJoinCode({ all = false, children: ids = [], role = 'parents' } = {}) {
        const { store, db } = await load();
        const code = Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => ALPHABET[byte % ALPHABET.length]).join('');
        const expires = new Date(Date.now() + 7 * 864e5);
        await store.setDoc(store.doc(db, 'joinCodes', code), { all: !!all, children: all ? [] : ids, role, created: new Date().toISOString(), expires });
        return { code, expires };
    }
    async function devices() { const { store, db } = await load(); return (await store.getDocs(store.collection(db, 'devices'))).docs.map(entry => ({ id: entry.id, ...entry.data() })); }
    async function removeDevice(uid) { const { store, db } = await load(); await store.deleteDoc(store.doc(db, 'devices', uid)); }
    // ---- Parents: a private link opens the board and the apps until the account's end date (2026-12-26) ----
    // The link carries a random key (12 characters, no name and no number in it), and the ticket's id is that key.
    // Before, the key was a hash of the child's name and 6-digit number, which a program could guess by trying numbers:
    // such a ticket is now kept only while a phone that joined with it still uses it.
    // The database rules check the ticket on every read and write, so closing the ticket locks every phone at once.
    async function parentKey(name, code) {
        const bytes = new TextEncoder().encode(normalizeName(name) + '|' + String(code).replace(/\D/g, ''));
        return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
    }
    const newKey = () => { let key = ''; while (key.length < 12) for (const byte of crypto.getRandomValues(new Uint8Array(16))) if (byte < 248 && key.length < 12) key += ALPHABET[byte % ALPHABET.length]; return key; };
    /** Makes or renews the parents' ticket and returns the link's key. renew: a new key; the old link stops everywhere. */
    async function ticket(child, renew = false) {
        const { store, db } = await load(), open = !child.paused && child.until && Date.parse(child.until) > Date.now();
        const value = { all: false, children: [child.id], role: 'parents', created: new Date().toISOString(), expires: open ? new Date(child.until) : new Date(0) };
        const [tickets, phones] = await Promise.all(['joinCodes', 'devices'].map(async part => (await store.getDocs(store.collection(db, part))).docs));
        const used = new Set(phones.map(entry => entry.data().code)), mine = entry => { const t = entry.data(); return !t.all && t.role === 'parents' && (t.children || []).length === 1 && t.children[0] === child.id; };
        // The key lives only in the ticket's id, which the owner alone can list. It is never written in the child's
        // document: the phones read that one, so a phone locked out by a new link would have read the new key there.
        const key = !renew && tickets.find(entry => /^[A-HJ-NP-Z2-9]{12}$/.test(entry.id) && mine(entry))?.id || newKey();
        for (const entry of tickets) {
            if (entry.id === key || !mine(entry)) continue;
            if (renew || !used.has(entry.id)) await store.deleteDoc(entry.ref); else await store.setDoc(entry.ref, value);
        }
        await store.setDoc(store.doc(db, 'joinCodes', key), value);
        return key;
    }
    /** The on/off switch of the parents' access. Off: their screens say it is locked for now, and the database refuses them. */
    async function setAccess(child, on) {
        const { store, db } = await load(), save = () => store.setDoc(store.doc(db, 'children', child.id), { paused: !on, updated: new Date().toISOString() }, { merge: true });
        const close = () => ticket({ ...child, paused: !on });
        // Off: the child's page first, so an open phone sees the message at once; on: the ticket first, so the phone may read again.
        if (on) { await close(); await save(); } else { await save(); await close(); }
        child.paused = !on;
    }
    /** Sets how long the child's account is valid (3, 6, 9 or 12 months from today) and renews the parents' ticket. */
    async function setUntil(child, months) {
        const { store, db } = await load(), until = new Date(); until.setMonth(until.getMonth() + months);
        await store.setDoc(store.doc(db, 'children', child.id), { until: until.toISOString(), months, updated: new Date().toISOString() }, { merge: true });
        await ticket({ ...child, until: until.toISOString() });
        return until.toISOString();
    }
    // ---- Specialists (the owner's board) ----
    // specialists/{id}: { name, place, until, months, cases, apps[], assess, forms[], paused, agreed, agreedOn, seen, created, updated }.
    // cases: how many children the specialist may add (2027-01-02); a card without it means 10. Lowering it deletes nothing.
    // Their link's key is the id of a ticket, like the parents' one, so only the owner can list it.
    async function specialists() { const { store, db } = await load(); return (await store.getDocs(store.collection(db, 'specialists'))).docs.map(entry => ({ id: entry.id, ...entry.data() })); }
    /** Makes or keeps the specialist's ticket and returns the link's key. renew: a new key; the old link stops everywhere. */
    async function specialistKey(who, renew = false) {
        const { store, db } = await load(), tickets = (await store.getDocs(store.collection(db, 'joinCodes'))).docs.filter(entry => entry.data().specialist === who.id);
        const key = !renew && tickets.find(entry => /^[A-HJ-NP-Z2-9]{12}$/.test(entry.id))?.id || newKey();
        for (const entry of tickets) if (entry.id !== key) await store.deleteDoc(entry.ref);
        await store.setDoc(store.doc(db, 'joinCodes', key), { all: false, children: [], role: 'specialist', specialist: who.id, created: new Date().toISOString(), expires: new Date(who.until) });
        return key;
    }
    /** Adds a specialist (no id) or changes one. months (3, 6, 9, 12) sets a new end date from today. Returns the whole record. */
    async function saveSpecialist(who, changes) {
        const { store, db } = await load(), now = new Date().toISOString(), next = { ...changes, updated: now };
        if (changes.months) { const until = new Date(); until.setMonth(until.getMonth() + changes.months); next.until = until.toISOString(); }
        const ref = who?.id ? store.doc(db, 'specialists', who.id) : store.doc(store.collection(db, 'specialists'));
        const value = who?.id ? next : { name: '', place: '', cases: 10, apps: [], assess: false, forms: [], paused: false, agreed: false, created: now, ...next };
        await store.setDoc(ref, value, { merge: true });
        const all = { ...(who || {}), ...value, id: ref.id }; if (!who?.id || changes.months) await specialistKey(all);
        return all;
    }
    /** Deletes a specialist with everything: their link, their devices, and every child they added with all that was saved. */
    async function removeSpecialist(id) {
        const { store, db } = await load();
        await markGone(store, db, id); await closeLinks(store, db, t => t.specialist === id);
        for (const child of (await everyChild()).filter(entry => entry.specialist === id)) await removeChild(child.id, { gone: false, links: false });
        await store.deleteDoc(store.doc(db, 'specialists', id));
    }
    // A form or a test on a specialist's device: no cloud button, and no way to the clinic board or its lists.
    if (root.document && pro()) {
        const page = document.documentElement, tag = document.createElement('style'); page.classList.add('suite-pro');
        tag.textContent = '.suite-pro :is([data-pro-hide],[data-cloud-signin],[data-wcloud],[data-action=clinic],[data-cloud],#open-dashboard,#fd-cloud,a[href*="forms/dashboard"],a[href*="forms/hub"],a[href*="../dashboard"],a[href*="../hub"]){display:none!important}'; (document.head || page).append(tag);
        // The house in the header leads to the portal, not to the owner's list of forms.
        const home = () => document.querySelectorAll('header a[href$="../index.html"],header a[href$="../"],header a[href*="forms.h"]').forEach(a => { a.href = 'https://hamada013.github.io/apps/pro/'; for (const k of ['aria-label', 'title', 'data-label-ar']) if (a.hasAttribute(k)) a.setAttribute(k, 'البوابة'); });
        document.readyState === 'loading' ? document.addEventListener('DOMContentLoaded', home) : home();
    }
    root.SpeechCloud = { specialist, everyChild, specialists, specialistKey, saveSpecialist, removeSpecialist, parentKey, ticket, setAccess, setUntil, load, onUser, signIn, signOut, user, explain, children, assessments, saveAssessment, childFor, normalizeName, formatCode, validCode, checkDigit,
        createChild, setApps, setGender, setProfile, rename, records, removeAssessment, removeChild, makeJoinCode, devices, removeDevice };
})(globalThis);
