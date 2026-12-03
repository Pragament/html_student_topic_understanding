/* In-memory stand-in for supabase-js, used ONLY for browser UI tests (the sandbox cannot reach the real database).
 * It imitates: auth (email/password), school scoping like RLS, and the RPC functions the apps call.
 * It does NOT prove anything about the real database policies — that is what tests/rls_isolation_test.sql is for. */
(function () {
    var uid = 1; function id() { return 'id' + (uid++); }
    var DB = window.__DB = {
        schools: [{ id: 'S1', code: 'DPSS', name: 'Delhi Public Secondary School', is_active: true }, { id: 'S2', code: 'GHS', name: 'Green Hills School', is_active: true }],
        users: [
            { id: 'u1', email: 'principal@dpss.test', password: 'pw1', name: 'DPSS Principal', role: 'principal', school_id: 'S1', is_active: true },
            { id: 'u2', email: 'teacher@dpss.test', password: 'pw1', name: 'DPSS Teacher', role: 'teacher', school_id: 'S1', is_active: true },
            { id: 'u3', email: 'student@dpss.test', password: 'pw1', name: 'Asha Rao', role: 'student', school_id: 'S1', is_active: true },
            { id: 'u4', email: 'principal@ghs.test', password: 'pw2', name: 'GHS Principal', role: 'principal', school_id: 'S2', is_active: true }
        ],
        students: [
            { school_id: 'S1', admission_number: 'A001', name: 'Asha Rao', class: '6', section: 'A', user_id: 'u3', is_active: true },
            { school_id: 'S1', admission_number: 'A002', name: 'Ravi Shah', class: '7', section: 'B', user_id: null, is_active: true },
            { school_id: 'S2', admission_number: 'G001', name: 'Gita Rao', class: '6', section: 'A', user_id: null, is_active: true }],
        books: [{ school_id: 'S1', id: 'bk1', title: 'Wings of Fire', author: 'APJ', isbn: '1', category: 'General', tags: [], status: 'available', borrowed_by: null, created_at: '2026-01-01', updated_at: '2026-01-01', revisions: [] },
            { school_id: 'S2', id: 'bkG', title: 'GHS Secret Book', author: 'X', isbn: '2', category: 'General', tags: [], status: 'available', borrowed_by: null, created_at: '2026-01-01', updated_at: '2026-01-01', revisions: [] }],
        library_transactions: [], reservations: [], transactions: [], fees: { A001: 10000 }, paid: [], rcp: 0
    };
    var session = null, listeners = [];
    var me = function () { return session && DB.users.find(function (u) { return u.id === session.user.id; }); };
    var sch = function () { var u = me(); return u && u.school_id; };
    function err(m) { return { data: null, error: { message: m } }; }
    function clone(o) { return JSON.parse(JSON.stringify(o)); }

    var RPC = {
        save_student_topic_progress: function (a) { var u = me(); if (!u || !['teacher', 'hod', 'principal', 'vice_principal', 'admin', 'super_admin'].includes(u.role)) return err('Only teaching staff can record topic understanding'); var st = DB.students.find(function (x) { return x.school_id === u.school_id && x.admission_number === a.p_admission; }); if (!st) return err('Student not found in your school'); st.topic_progress = a.p_progress; return { data: null }; },
        school_lookup: function (a) { return { data: DB.schools.filter(function (s) { return s.is_active && s.code === String(a.p_code).trim().toUpperCase(); }).map(function (s) { return { id: s.id, code: s.code, name: s.name }; }) }; },
        verify_school_membership: function (a) { var u = me(), s = u && DB.schools.find(function (x) { return x.id === u.school_id; }); return { data: !!(u && u.is_active && s && s.code === String(a.p_code).toUpperCase()) }; },
        my_admission_number: function () { var s = DB.students.find(function (x) { return x.user_id === (me() || {}).id && x.school_id === sch(); }); return { data: s ? s.admission_number : null }; },
        borrow_library_book: function (a) {
            if (!['principal', 'admin'].includes(me().role)) return err('Only library staff can lend books');
            var b = DB.books.find(function (x) { return x.school_id === sch() && x.id === a.p_book_id; }); if (!b) return err('Book not found');
            if (b.status !== 'available') return err('This book is not available (it is ' + b.status + ')');
            var t = { school_id: sch(), id: id(), book_id: b.id, student_id: a.p_student_id, type: 'borrow', archived: false, due_date: '2026-12-31', returned_at: null, created_by: me().email, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), revisions: [] };
            DB.library_transactions.push(t); b.status = 'borrowed'; b.borrowed_by = a.p_student_id; return { data: { ok: true, transaction_id: t.id } };
        },
        return_library_book: function (a) {
            var t = DB.library_transactions.find(function (x) { return x.school_id === sch() && x.id === a.p_transaction_id; }); if (!t) return err('Transaction not found');
            if (t.returned_at) return err('This book is already returned or is not a borrow record');
            t.returned_at = new Date().toISOString(); var b = DB.books.find(function (x) { return x.school_id === sch() && x.id === t.book_id; }); b.status = 'available'; b.borrowed_by = null;
            DB.library_transactions.push({ school_id: sch(), id: id(), book_id: t.book_id, student_id: t.student_id, type: 'return', archived: false, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), revisions: [] }); return { data: { ok: true } };
        },
        archive_library_transaction: function (a) { var t = DB.library_transactions.find(function (x) { return x.school_id === sch() && x.id === a.p_transaction_id; }); if (!t) return err('Transaction not found'); t.archived = true; t.archive_reason = a.p_reason; return { data: { ok: true } }; },
        fee_student_search: function (a) {
            if (me().role !== 'principal') return err('Ledger access denied');
            var q = String(a.p_query).toLowerCase();
            return { data: DB.students.filter(function (s) { return s.school_id === sch() && (s.name.toLowerCase().includes(q) || s.admission_number.toLowerCase().includes(q) || (s.class + s.section).toLowerCase().includes(q)); }).map(function (s) { var asg = DB.fees[s.admission_number] || 0, pd = DB.paid.filter(function (p) { return p.adm === s.admission_number; }).reduce(function (n, p) { return n + p.amount; }, 0); return { admission_number: s.admission_number, student_name: s.name, class: s.class, section: s.section, father_name: null, phone: null, total_assigned: asg, total_paid: pd, total_due: Math.max(asg - pd, 0) }; }) };
        },
        fee_student_dues: function (a) { var asg = DB.fees[a.p_admission] || 0; if (!asg) return { data: [] }; var pd = DB.paid.filter(function (p) { return p.adm === a.p_admission; }).reduce(function (n, p) { return n + p.amount; }, 0); return { data: [{ fee_type: 'Tuition', assigned: asg, paid: pd, due: Math.max(asg - pd, 0) }] }; },
        record_fee_payment: function (a) {
            if (me().role !== 'principal') return err('Ledger access denied');
            if (!(a.p_amount > 0)) return err('Amount must be greater than zero');
            var dup = DB.paid.find(function (p) { return p.key && p.key === a.p_idempotency_key; });
            var s = DB.students.find(function (x) { return x.school_id === sch() && x.admission_number === a.p_admission; }); if (!s) return err('Student not found in this school');
            if (!dup) {
                var asg = DB.fees[a.p_admission] || 0, pd = DB.paid.filter(function (p) { return p.adm === a.p_admission; }).reduce(function (n, p) { return n + p.amount; }, 0);
                if (a.p_amount > asg - pd) return err('Payment of ' + a.p_amount + ' exceeds the outstanding balance of ' + (asg - pd) + ' for Tuition');
                dup = { adm: a.p_admission, amount: a.p_amount, key: a.p_idempotency_key, no: 'RCP-2026-' + String(++DB.rcp).padStart(6, '0'), mode: a.p_mode, date: a.p_date, month: a.p_fee_month, fee: 'Tuition', dupl: false };
                DB.paid.push(dup); DB.transactions.push({ type: 'income', amount: a.p_amount });
            } else dup = Object.assign({}, dup, { dupl: true });
            var tot = DB.paid.filter(function (p) { return p.adm === a.p_admission; }).reduce(function (n, p) { return n + p.amount; }, 0), asg2 = DB.fees[a.p_admission];
            return { data: { ok: true, duplicate: dup.dupl, receipt_no: dup.no, date: dup.date, school_name: 'Delhi Public Secondary School', admission_number: s.admission_number, student_name: s.name, class: s.class, section: s.section, fee_type: 'Tuition', academic_year: a.p_academic_year, fee_month: a.p_fee_month, amount: dup.amount, payment_mode: dup.mode, collected_by: me().email, assigned_total: asg2, paid_total: tot, balance: asg2 - tot } };
        },
        ledger_report: function () { var inc = DB.paid.reduce(function (n, p) { return n + p.amount; }, 0); return { data: { summary: { opening_balance: 0, total_income: inc, total_expense: 0, fee_collection: inc, closing_balance: inc }, periods: [{ period: '2026-11-29', opening_balance: 0, income: inc, expense: 0, fee_collection: inc, closing_balance: inc, entries: DB.paid.length }], by_mode: [], by_head: [] } }; },
        fee_payment_history: function () { return { data: [] }; }, fee_pending_summary: function () { return { data: [] }; }
    };

    function Q(table) {
        var f = [], op = 'select', payload = null, one = false, lim = null, ord = null, isFilters = [];
        var q = {
            select: function () { return q; }, insert: function (p) { op = 'insert'; payload = p; return q; }, update: function (p) { op = 'update'; payload = p; return q; },
            upsert: function (p) { op = 'upsert'; payload = p; return q; }, delete: function () { op = 'delete'; return q; },
            eq: function (c, v) { f.push([c, v]); return q; }, is: function (c, v) { isFilters.push([c, v]); return q; }, order: function (c) { ord = c; return q; }, range: function () { return q; }, limit: function (n) { lim = n; return q; },
            maybeSingle: function () { one = 'maybe'; return q; }, single: function () { one = 'single'; return q; },
            then: function (res, rej) { return Promise.resolve(run()).then(res, rej); }
        };
        function run() {
            var rows = DB[table]; if (!Array.isArray(rows)) return { data: [], error: null };
            var u = me(); if (!u && table !== 'schools') return err('permission denied (no session)');
            var scoped = rows.filter(function (r) { return !('school_id' in r) || r.school_id === u.school_id; });
            if (table === 'library_transactions' || table === 'reservations') { if (u.role === 'student') { var adm = RPC.my_admission_number().data; scoped = scoped.filter(function (r) { return r.student_id === adm; }); } }
            if (op === 'insert' || op === 'upsert') {
                if (table === 'books' && !['principal', 'admin'].includes(u.role)) return err('new row violates row-level security policy for table "books"');
                var arr = Array.isArray(payload) ? payload : [payload], out = [];
                arr.forEach(function (p) { var row = Object.assign({ school_id: u.school_id, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), revisions: [], tags: [] }, clone(p)); if (op === 'upsert') { var ex = rows.find(function (r) { return r.school_id === row.school_id && (r.id || r.admission_number) === (row.id || row.admission_number); }); if (ex) { Object.assign(ex, row); out.push(ex); return; } } rows.push(row); out.push(row); });
                return finish(out);
            }
            f.forEach(function (c) { scoped = scoped.filter(function (r) { return r[c[0]] === c[1]; }); });
            isFilters.forEach(function (c) { scoped = scoped.filter(function (r) { return (r[c[0]] == null) === (c[1] === null); }); });
            if (op === 'update') { scoped.forEach(function (r) { Object.assign(r, clone(payload)); }); return finish(scoped); }
            if (op === 'delete') { scoped.forEach(function (r) { rows.splice(rows.indexOf(r), 1); }); return { data: scoped, error: null }; }
            if (ord) scoped = scoped.slice().sort(function (a, b) { return String(a[ord]).localeCompare(String(b[ord])); });
            if (lim != null) scoped = scoped.slice(0, lim);
            // embedded resources used by the Library (books(title), students(name,...))
            scoped = scoped.map(function (r) { var c = clone(r); if (table === 'library_transactions' || table === 'reservations') { var b = DB.books.find(function (x) { return x.school_id === r.school_id && x.id === r.book_id; }), s = DB.students.find(function (x) { return x.school_id === r.school_id && x.admission_number === r.student_id; }); c.books = b ? { title: b.title } : null; c.students = s ? { name: s.name, admission_number: s.admission_number } : null; } return c; });
            return finish(scoped);
        }
        function finish(list) { list = clone(list); if (one) { if (!list.length) return { data: null, error: one === 'single' ? { message: 'no rows' } : null }; return { data: list[0], error: null }; } return { data: list, error: null }; }
        return q;
    }

    window.supabase = {
        createClient: function () {
            return {
                auth: {
                    getSession: async function () { return { data: { session: session }, error: null }; },
                    signInWithPassword: async function (c) {
                        var u = DB.users.find(function (x) { return x.email === c.email && x.password === c.password; });
                        if (!u) return { data: { session: null, user: null }, error: { message: 'Invalid login credentials' } };
                        session = { access_token: 'tok-' + u.id, user: { id: u.id, email: u.email, user_metadata: { full_name: u.name } } };
                        try { localStorage.setItem('school-auth', JSON.stringify({ uid: u.id })); } catch (e) { }
                        listeners.forEach(function (l) { l('SIGNED_IN', session); }); return { data: { session: session, user: session.user }, error: null };
                    },
                    signOut: async function () { session = null; try { localStorage.removeItem('school-auth'); } catch (e) { } listeners.forEach(function (l) { l('SIGNED_OUT', null); }); return { error: null }; },
                    onAuthStateChange: function (cb) { listeners.push(cb); return { data: { subscription: { unsubscribe: function () { } } } }; },
                    signUp: async function () { return { data: {}, error: { message: 'signup disabled in test' } }; }
                },
                rpc: async function (name, args) { if (!RPC[name]) return { data: null, error: { message: 'function ' + name + ' not found' } }; if (name !== 'school_lookup' && !me()) return { data: null, error: { message: 'permission denied (not signed in)' } }; var r = RPC[name](args || {}); return { data: r.data === undefined ? null : r.data, error: r.error || null }; },
                from: function (t) { return Q(t); },
                storage: { from: function () { return { upload: async function () { return { error: null }; }, getPublicUrl: function () { return { data: { publicUrl: '' } }; } }; } },
                channel: function () { return { on: function () { return this; }, subscribe: function () { return this; } }; }, removeChannel: function () { }
            };
        }
    };
    // restore a session after page reloads (persistSession behaviour)
    try { var s = JSON.parse(localStorage.getItem('school-auth') || 'null'); if (s && s.uid) { var uu = DB.users.find(function (x) { return x.id === s.uid; }); if (uu) session = { access_token: 'tok-' + uu.id, user: { id: uu.id, email: uu.email, user_metadata: { full_name: uu.name } } }; } } catch (e) { }
})();
