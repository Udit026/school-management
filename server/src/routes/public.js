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

module.exports = r;
