// No-login API of a school. There is no public website any more: only what the login page and printouts need.
const express = require('express');
const { one } = require('../db');

const r = express.Router();

// who am I talking to: name / logo / contact details for the login page and for the header of printed documents
r.get('/tenant', async (req, res, next) => {
  try {
    const i = (await one('SELECT name, tagline, logo_url, address, phone, email, website, principal FROM school_info WHERE id=1')) || {};
    res.json({ ...i, code: req.school.code, name: i.name || req.school.name });
  } catch (e) { next(e); }
});

/* ---------- Online admission form (only when the school has switched it on in Settings) ---------- */
const { many, query } = require('../db');
const { tooMany, addFail } = require('../throttle');
const { getSetting, isISODate, todayISO, notify } = require('../services');

r.get('/admission-form', async (req, res, next) => {
  try {
    const open = (await getSetting('online_admission', 'false')) === 'true';
    const i = (await one('SELECT name, logo_url, address, phone, email FROM school_info WHERE id=1')) || {};
    res.json({ open, school: { ...i, name: i.name || req.school.name, code: req.school.code },
      classes: open ? await many('SELECT id, name FROM courses ORDER BY sort_order, id') : [] });
  } catch (e) { next(e); }
});

const clip = (v, n) => (v == null ? '' : String(v).replace(/\s+/g, ' ').trim().slice(0, n));
r.post('/admission-form', async (req, res, next) => {
  try {
    if ((await getSetting('online_admission', 'false')) !== 'true') return res.status(403).json({ error: 'The school is not taking admission forms online right now.' });
    const b = req.body || {};
    // a hidden box that people never see: only robots fill it in
    if (b.website) return res.status(201).json({ ok: true });
    const tkey = `apply|${req.school.code}|${req.ip || ''}`;
    if (await tooMany(tkey)) return res.status(429).json({ error: 'Too many forms were sent from here. Please try again after some time.' });
    const child = clip(b.child_name, 150), parent = clip(b.parent_name, 150);
    const phone = clip(b.phone, 20).replace(/[\s-]/g, '');
    const email = clip(b.email, 150);
    if (child.length < 2) return res.status(400).json({ error: "Please write the child's name" });
    if (parent.length < 2) return res.status(400).json({ error: "Please write the parent's name" });
    if (!/^(\+?91)?[6-9]\d{9}$/.test(phone)) return res.status(400).json({ error: 'Please write a valid 10-digit mobile number' });
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return res.status(400).json({ error: 'The email address is not valid' });
    if (b.dob && (!isISODate(b.dob) || b.dob >= todayISO())) return res.status(400).json({ error: 'Date of birth is not valid' });
    if (b.gender && !['M', 'F', 'O'].includes(b.gender)) return res.status(400).json({ error: 'Gender is not valid' });
    const course = b.course_id ? await one('SELECT id, name FROM courses WHERE id=$1', [b.course_id]) : null;
    if (!course) return res.status(400).json({ error: 'Please choose the class' });
    const mobile = phone.slice(-10);
    const same = await one(`SELECT COUNT(*)::int AS n FROM inquiries WHERE source='Online' AND RIGHT(REGEXP_REPLACE(COALESCE(phone,''), '\\D', '', 'g'), 10)=$1 AND created_at > NOW() - INTERVAL '1 day'`, [mobile]);
    if (same.n >= 3) return res.status(429).json({ error: 'A form with this mobile number was already sent today. The school will contact you.' });
    await addFail(tkey);
    const q = await one(`INSERT INTO inquiries (name, email, phone, course_id, inquiry_type, message, status, parent_name, dob, gender, address, prev_school, source)
      VALUES ($1,$2,$3,$4,'Admission',$5,'New',$6,$7,$8,$9,$10,'Online') RETURNING id`,
      [child, email || null, mobile, course.id, clip(b.message, 1000) || null, parent, b.dob || null, b.gender || null, clip(b.address, 500) || null, clip(b.prev_school, 200) || null]);
    const admins = await many(`SELECT id FROM users WHERE role='admin' AND is_active`);
    for (const a of admins) await notify(a.id, 'New online admission form', `${child} for ${course.name} (parent ${parent}, ${mobile}).`, '/app/inquiries');
    res.status(201).json({ ok: true, reference: 'ADM-' + q.id });
  } catch (e) { next(e); }
});

module.exports = r;
