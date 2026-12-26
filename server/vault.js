'use strict';

// Loads the original bonzi.gay vault.json: regex codes, tagged dialog chains and random dialog.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'vault.json'), 'utf-8'));
const codes = data.codes.map((c) => ({ ...c, regex: c.matches ? new RegExp(c.matches, 'i') : null }));
const hats = [...new Set(codes.map((c) => c.unlocks).filter(Boolean))];

// Which tagged line each IP is currently looking at. Kept on the server so clients can't skip ahead.
const state = new Map();
const TTL = 10 * 60000;
setInterval(() => {
	const now = Date.now();
	for (const [ip, s] of state) if (now > s.expires) state.delete(ip);
}, 60000).unref();

// A line is either "text" or { tag, text }.
function say(ip, line, unlock) {
	const { tag, text } = typeof line === 'string' ? { text: line } : line;
	if (tag) state.set(ip, { tag, expires: Date.now() + TTL });
	else state.delete(ip);
	return { message: text, unlock };
}

function answer(ip, guess) {
	const s = state.get(ip);
	const tag = s && s.expires > Date.now() ? s.tag : undefined;
	// First match wins, so the order of "codes" in vault.json matters.
	const code = codes.find((c) => (!c.tag || c.tag === tag) && (!c.regex || c.regex.test(guess)));
	if (code) return say(ip, code.response, code.unlocks);
	return say(ip, data.randomDialog[crypto.randomInt(data.randomDialog.length)]);
}

module.exports = { answer, hats };