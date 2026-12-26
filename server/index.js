'use strict';

const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const net = require('net');
const vm = require('vm');
const config = require('./config');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { maxHttpBufferSize: 1e5 });

/* ------------------------------------------------------------------ sanitising */

// Same pipeline as the reference blankify(), minus HTML escaping. This client escapes
// chat text, names, tags and polls itself (markup()/sanitize()), so escaping here as
// well would show "&#39;" to users. Use esc() for the few fields it inserts raw.
function clean(input, maxLength = config.limits.message) {
	if (typeof input !== 'string') return '';
	return input
		.slice(0, maxLength * 2)
		.normalize('NFKC')
		.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u2028-\u202E\u2066-\u2069\uFEFF]/g, '')
		.trim()
		.replace(/[ \t]+/g, ' ')
		.replace(/\n{3,}/g, '\n\n')
		.slice(0, maxLength);
}
const esc = (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isPlainObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
const newId = (bytes = 8) => crypto.randomBytes(bytes).toString('hex');

/* ------------------------------------------------------------------ IPs, proxies, limits */

function getIp(headers, address) {
	let ip = address || '127.0.0.1';
	const forwarded = headers['x-forwarded-for'];
	// The last entry is the one our own proxy appended; earlier ones are client-controlled.
	if (config.trustProxy && forwarded) ip = String(forwarded).split(',').pop().trim();
	return ip.replace(/^::ffff:/, '');
}

const blocklist = new net.BlockList();
const badDir = path.join(__dirname, 'badip');
for (const file of fs.existsSync(badDir) ? fs.readdirSync(badDir) : []) {
	if (!file.endsWith('.txt') || file === 'README.txt') continue;
	for (const line of fs.readFileSync(path.join(badDir, file), 'utf-8').split('\n')) {
		const [addr, prefix] = line.trim().split(/\s+/)[0].split('/');
		const family = net.isIP(addr);
		if (!family) continue;
		if (prefix) blocklist.addSubnet(addr, Number(prefix), `ipv${family}`);
		else blocklist.addAddress(addr, `ipv${family}`);
	}
}
const isProxy = (ip) => net.isIP(ip) !== 0 && blocklist.check(ip, `ipv${net.isIP(ip)}`);

const windows = new Map();
function allow(key, max, ms = 60000) {
	const now = Date.now();
	let w = windows.get(key);
	if (!w || now > w.reset) windows.set(key, w = { count: 0, reset: now + ms });
	return ++w.count <= max;
}
setInterval(() => {
	const now = Date.now();
	for (const [key, w] of windows) if (now > w.reset) windows.delete(key);
}, 60000).unref();

const loginWatch = new Map(); // ip -> { instances, last }

/* ------------------------------------------------------------------ bans */

const bansFile = path.join(__dirname, 'data', 'bans.json');
let bans = new Map(); // ip -> { reason, end (ms epoch) | null, key }
try {
	bans = new Map(Object.entries(JSON.parse(fs.readFileSync(bansFile, 'utf-8'))));
} catch (e) {
	if (e.code !== 'ENOENT') throw e; // never silently discard a damaged ban list
}
function saveBans() {
	fs.mkdirSync(path.dirname(bansFile), { recursive: true });
	fs.writeFileSync(bansFile + '.tmp', JSON.stringify(Object.fromEntries(bans), null, 2));
	fs.renameSync(bansFile + '.tmp', bansFile);
}
function activeBan(ip) {
	const ban = bans.get(ip);
	if (ban && ban.end !== null && ban.end <= Date.now()) {
		bans.delete(ip);
		saveBans();
		return null;
	}
	return ban || null;
}

/* ------------------------------------------------------------------ rooms, users */

const rooms = new Map();   // Map, not {}, so a room called "__proto__" is just a room
const users = new Map();   // user id -> user (logged in only)
const history = new Map(); // msgid -> { userId, ip, room }
const shushed = new Set(); // IPs, so rejoining does not lift a shush
const unlocks = new Map(); // ip -> Set of vault hats

function createRoom(id, owner) {
	const room = { id, owner, isPublic: id === 'default', members: new Map(), polls: new Map(), msgids: [] };
	rooms.set(id, room);
	return room;
}
createRoom('default', 'none');

const publicUser = (u) => ({
	name: u.name,
	color: [u.color, ...u.hats].join(' '),
	speed: u.speed,
	pitch: u.pitch,
	tag: u.tag,
	typing: u.typing,
	role: u.level,
	muted: shushed.has(u.ip),
});
const toRoom = (u, event, data) => io.to('r:' + u.roomId).emit(event, data);
const update = (u) => toRoom(u, 'update', { guid: u.id, userPublic: publicUser(u) });
const notice = (u, text, title = 'BonziWORLD') => u.socket.emit('alert', { title, text });

function removeUser(u) {
	if (!users.delete(u.id)) return;
	const room = rooms.get(u.roomId);
	room.members.delete(u.id);
	u.socket.leave('r:' + u.roomId);
	toRoom(u, 'leave', { guid: u.id });
	if (room.members.size === 0 && room.id !== 'default') rooms.delete(room.id);
	const watch = loginWatch.get(u.ip);
	if (watch) {
		watch.instances--;
		watch.last = Date.now();
		if (watch.instances < 1) loginWatch.delete(u.ip);
	}
}

/* ------------------------------------------------------------------ moderation helpers */

function kickUser(target, reason) {
	removeUser(target);
	target.socket.emit('kick', { reason: esc(reason) });
	target.socket.disconnect(true);
}

function banIp(ip, minutes, reason) {
	const ban = { reason, end: minutes === null ? null : Date.now() + minutes * 60000, key: newId() };
	bans.set(ip, ban);
	saveBans();
	for (const socket of io.sockets.sockets.values()) {
		if (socket.data.ip !== ip) continue;
		if (socket.data.user) removeUser(socket.data.user);
		socket.emit('ban', { reason: esc(ban.reason), end: ban.end });
		socket.disconnect(true);
	}
}

// Admin-supplied regexes run under a hard timeout so a bad pattern cannot freeze the server.
const filters = new Map(); // id -> { pattern, regex, minutes, expires }
const regexContext = vm.createContext(Object.create(null));
const regexScript = new vm.Script('r.test(s)');
function safeTest(regex, text) {
	regexContext.r = regex;
	regexContext.s = text;
	return regexScript.runInContext(regexContext, { timeout: 25 });
}

// Returns true (and acts) if a non-staff user trips a live flood filter.
function tripsFilter(u, text) {
	if (u.level >= 3) return false;
	for (const [id, f] of filters) {
		if (f.expires <= Date.now()) { filters.delete(id); continue; }
		try {
			if (!safeTest(f.regex, text)) continue;
		} catch {
			filters.delete(id);
			continue;
		}
		if (f.minutes > 0) banIp(u.ip, f.minutes, 'Automated flood filter');
		else kickUser(u, 'Automated flood filter');
		return true;
	}
	return false;
}

/* ------------------------------------------------------------------ chat queue */

// Reference behaviour (each pending action waits another rateLimit ms), with a queue cap.
function queue(u, fn) {
	if (u.pending >= config.maxPending) return;
	u.pending++;
	setTimeout(() => {
		u.pending--;
		if (users.get(u.id) !== u) return;
		try { fn(); } catch (e) { console.error(e); }
	}, u.pending * config.rateLimit);
}

function remember(u, text) {
	const msgid = newId();
	const room = rooms.get(u.roomId);
	history.set(msgid, { userId: u.id, ip: u.ip, room: room.id });
	u.recent.push(text);
	if (u.recent.length > 10) u.recent.shift();
	room.msgids.push(msgid);
	if (room.msgids.length > config.limits.history) history.delete(room.msgids.shift());
	return msgid;
}

// For anything that makes a bonzi speak or post. Honors shush and flood filters.
function speak(u, text, fn) {
	if (shushed.has(u.ip) || tripsFilter(u, text)) return;
	queue(u, () => { if (!shushed.has(u.ip)) fn(); });
}

function parseMedia(raw) {
	if (raw.length > config.limits.url) return null;
	let url;
	try { url = new URL(raw); } catch { return null; }
	// Compare the parsed hostname: a startsWith() check also accepts files.catbox.moe.evil.com
	if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
	if (!config.mediaHosts.includes(url.hostname)) return null;
	const file = url.pathname.toLowerCase();
	if (config.videoFormats.some((f) => file.endsWith(f))) return { type: 'video', url: url.href };
	if (config.imageFormats.some((f) => file.endsWith(f))) return { type: 'image', url: url.href };
	return null;
}

function createPoll(u, rawTitle, rawOptions) {
	const limits = config.poll;
	if (rawOptions.length < limits.minOptions || rawOptions.length > limits.maxOptions) return;
	if (rawTitle.length > limits.title || rawOptions.some((o) => o.length > limits.option)) return;
	const title = clean(rawTitle, limits.title);
	const options = rawOptions.map((o) => clean(o, limits.option));
	if (!title || options.some((o) => !o)) return;
	speak(u, [title, ...options].join(' '), () => {
		const room = rooms.get(u.roomId);
		const poll = newId();
		room.polls.set(poll, { optionCount: options.length });
		if (room.polls.size > limits.perRoom) room.polls.delete(room.polls.keys().next().value);
		toRoom(u, 'poll', { guid: u.id, poll, title, options });
	});
}

/* ------------------------------------------------------------------ commands */

const commands = new Map();
const command = (name, level, fn) => commands.set(name, { level, fn });

// Staff can only act on people ranked below them.
function targetOf(u, id) {
	const target = users.get(id);
	if (!target) return null;
	if (target !== u && target.level >= u.level) {
		notice(u, 'You cannot moderate someone of equal or higher rank.');
		return null;
	}
	return target;
}
// "<id> <rest of line>"
const splitTarget = (args) => {
	const i = args.indexOf(' ');
	return i < 0 ? [args, ''] : [args.slice(0, i), args.slice(i + 1)];
};

command('name', 1, (u, args) => {
	const name = clean(args, config.rooms.nameLength) || 'Anonymous';
	if (name === u.name || tripsFilter(u, name)) return;
	u.name = name;
	update(u);
});

command('color', 1, (u, args) => {
	const color = args.toLowerCase() || config.colors[crypto.randomInt(config.colors.length)];
	if (!config.colors.includes(color)) return;
	u.color = color;
	update(u);
});

command('hat', 1, (u, args) => {
	const { normal, holiday, blessed, vault, mod } = config.hats;
	const wanted = args.toLowerCase().split(' ').filter(Boolean);
	if (wanted[0] === 'none') {
		u.hats = [];
		return update(u);
	}
	if (wanted.length === 0) wanted.push(normal[crypto.randomInt(normal.length)]);
	const max = u.level >= 2 ? 3 : 1;
	let hats = [...u.hats];
	for (const hat of wanted.slice(0, max)) {
		const permitted = normal.includes(hat) || holiday.includes(hat)
			|| (blessed.includes(hat) && u.level >= 2)
			|| (mod.includes(hat) && u.level >= 3)
			|| (vault.includes(hat) && (u.level >= 3 || unlocks.get(u.ip)?.has(hat)));
		if (!permitted) {
			if ([...blessed, ...vault, ...mod].includes(hat)) notice(u, `The "${hat}" hat is locked.`);
			continue;
		}
		hats = hats.includes(hat) ? hats.filter((h) => h !== hat) : [...hats, hat].slice(-max);
	}
	u.hats = hats;
	update(u);
});

const voiceSetting = (key, min, max) => (u, args) => {
	const n = Number(args);
	if (!Number.isFinite(n)) return;
	u[key] = Math.min(max, Math.max(min, Math.round(n)));
	update(u);
};
command('speed', 1, voiceSetting('speed', 125, 275));
command('pitch', 1, voiceSetting('pitch', 15, 125));

// Canned animations: the client owns the scripts, the server only picks a shared seed.
const animation = (event, data = () => ({})) => (u, args) => {
	speak(u, args, () => toRoom(u, event, { guid: u.id, ...data(args) }));
};
const seeded = () => ({ rng: newId() });
command('joke', 1, animation('joke', seeded));
command('fact', 1, animation('fact', seeded));
command('backflip', 1, animation('backflip', (a) => ({ swag: a.toLowerCase() === 'swag' })));
for (const name of ['triggered', 'linux', 'pawn']) command(name, 1, animation(name));
for (const name of ['asshole', 'owo']) {
	command(name, 1, (u, args) => {
		const target = clean(args, config.rooms.nameLength);
		if (target) animation(name, () => ({ target }))(u, target);
	});
}
for (const name of ['rickroll', 'french']) {
	command(name, 1, (u, args) => { if (args) animation(name, () => ({ text: args }))(u, args); });
}

command('poll', 1, (u, args) => createPoll(u, args, ['Yes', 'No']));
command('advpoll', 1, (u, args) => {
	// The client backslash-escapes ";" and "\" inside each field.
	const fields = [''];
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '\\' && i + 1 < args.length) fields[fields.length - 1] += args[++i];
		else if (args[i] === ';') fields.push('');
		else fields[fields.length - 1] += args[i];
	}
	const [title, ...options] = fields;
	createPoll(u, title, options);
});

for (const name of ['img', 'image', 'video']) {
	command(name, 1, (u, args) => {
		const media = parseMedia(args);
		if (!media) return notice(u, 'Only https links to catbox, ibb or wikimedia image/video files are allowed.');
		speak(u, media.url, () => {
			toRoom(u, media.type, { guid: u.id, url: media.url, msgid: remember(u, media.url) });
		});
	});
}

function elevate(u, args) {
	if (!allow('pw:' + u.ip, 5)) return;
	const digest = (s) => crypto.createHash('sha256').update(s).digest();
	const matches = (words) => words.some((w) => crypto.timingSafeEqual(digest(w), digest(args)));
	const level = matches(config.godWords) ? 4 : matches(config.kingWords) ? 3 : 0;
	if (level <= u.level) return;
	u.level = level;
	u.socket.emit(level === 4 ? 'admin' : 'king');
	update(u);
}
command('godmode', 1, elevate);
command('pgodmode', 1, elevate);

for (const [name, color] of Object.entries(config.blessedColors)) {
	command(name, 2, (u) => { u.color = color; update(u); });
}

command('bless', 3, (u, args) => {
	const target = targetOf(u, args);
	if (!target || target.level >= 2) return;
	target.level = 2;
	target.color = 'blessed';
	target.socket.emit('blessed');
	update(target);
});

command('nameedit', 3, (u, args) => {
	const [id, rest] = splitTarget(args);
	const target = targetOf(u, id);
	const name = clean(rest, config.rooms.nameLength);
	if (!target || !name || name === 'null') return; // "null" = cancelled prompt()
	target.name = name;
	update(target);
});

command('tagedit', 3, (u, args) => {
	const [id, rest] = splitTarget(args);
	const target = targetOf(u, id);
	if (!target || rest === 'null') return;
	target.tag = clean(rest, config.limits.tag);
	update(target);
});

command('nuke', 3, (u, args) => {
	const target = targetOf(u, args);
	if (!target || target.nuked) return;
	target.nuked = true;
	toRoom(target, 'nuke', { guid: target.id });
	target.socket.emit('nuked');
	setTimeout(() => target.socket.disconnect(true), 6000);
});

command('kick', 3, (u, args) => {
	const [id, reason] = splitTarget(args);
	const target = targetOf(u, id);
	if (target && target !== u) kickUser(target, clean(reason, config.limits.reason) || 'Unknown');
});

command('tempban', 3, (u, args) => {
	const [length, rest] = splitTarget(args);
	const [id, reason] = splitTarget(rest);
	const target = targetOf(u, id);
	if (!target || target === u || !['short', 'long'].includes(length)) return;
	banIp(target.ip, length === 'short' ? 5 : 60, clean(reason, config.limits.reason) || 'Unknown');
});

command('shush', 3, (u, args) => {
	const target = targetOf(u, args);
	if (!target || target === u) return;
	if (!shushed.delete(target.ip)) shushed.add(target.ip);
	for (const other of users.values()) if (other.ip === target.ip) update(other);
});

command('ban', 4, (u, args) => {
	const [id, reason] = splitTarget(args);
	const target = targetOf(u, id);
	if (target && target !== u) banIp(target.ip, null, clean(reason, config.limits.reason) || 'Unknown');
});

command('info', 4, (u, args) => {
	const t = users.get(args);
	if (t) notice(u, `Name: ${t.name}\nID: ${t.id}\nIP: ${t.ip}\nRoom: ${t.roomId}\nRank: ${t.level}`, 'User info');
});

function deleteMessages(u, ids) {
	const room = rooms.get(u.roomId);
	for (const id of ids) history.delete(id);
	room.msgids = room.msgids.filter((id) => !ids.includes(id));
	toRoom(u, 'delete', { ids });
}

command('delete', 3, (u, args) => {
	if (history.get(args)?.room === u.roomId) deleteMessages(u, [args]);
});

command('banmsg', 3, (u, args) => {
	const entry = history.get(args);
	if (!entry || entry.room !== u.roomId) return;
	const sender = users.get(entry.userId);
	if (entry.ip === u.ip || (sender && sender.level >= u.level)) return;
	deleteMessages(u, [args]);
	banIp(entry.ip, 60, 'Banned for a message');
});

command('announce', 3, (u, args) => {
	if (args) io.emit('alert', { title: 'Announcement', text: args });
});

const selfQueued = new Set(['img', 'image', 'video', 'joke', 'fact', 'backflip', 'triggered', 'linux', 'pawn',
	'asshole', 'owo', 'rickroll', 'french', 'poll', 'advpoll']);

/* ------------------------------------------------------------------ admin panel */

function sendAdminData(u) {
	for (const [id, f] of filters) if (f.expires <= Date.now()) filters.delete(id);
	for (const ip of [...bans.keys()]) activeBan(ip);
	u.socket.emit('admin_data', {
		bans: [...bans].map(([ip, b]) => ({ key: b.key, reason: b.reason, end: b.end, ip: u.level >= 4 ? ip : null })),
		filters: [...filters].map(([id, f]) => ({ id, pattern: f.pattern, minutes: f.minutes, expires: f.expires })),
	});
}

function regexBan(u, data) {
	const { pattern, minutes, apply } = data;
	if (typeof pattern !== 'string' || !pattern || pattern.length > config.limits.regex) return;
	if (!Number.isInteger(minutes) || minutes < 0 || minutes > 10080) return;
	let regex;
	const matches = [];
	try {
		regex = new RegExp(pattern, 'i');
		if (safeTest(regex, '')) return notice(u, 'That pattern matches empty text, so it would hit everyone.');
		for (const t of users.values()) {
			if (t.level >= 3 || t.ip === u.ip) continue;
			if ([t.name, ...t.recent].some((s) => safeTest(regex, s))) matches.push(t);
		}
	} catch {
		return notice(u, 'Invalid or too expensive regular expression.');
	}
	u.socket.emit('admin_preview', { names: matches.slice(0, 50).map((t) => t.name), total: matches.length });
	if (apply !== true) return;
	filters.set(newId(), { pattern, regex, minutes, expires: Date.now() + 15 * 60000 });
	for (const t of matches) {
		if (users.get(t.id) !== t) continue; // already removed with a shared IP
		if (minutes > 0) banIp(t.ip, minutes, 'Flood filter');
		else kickUser(t, 'Flood filter');
	}
	sendAdminData(u);
}

/* ------------------------------------------------------------------ HTTP */

app.use(cors());
// Cross-origin isolation: lipspeak.wasm (TTS) needs SharedArrayBuffer.
app.use((req, res, next) => {
	res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
	res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
	next();
});
app.use(express.static(path.join(__dirname, '..', 'client'), { dotfiles: 'ignore' }));

app.post('/vault', express.json({ limit: '1kb' }), (req, res) => {
	const ip = getIp(req.headers, req.socket.remoteAddress);
	const reply = (message, unlock) => res.json({ message, unlock, tag: newId() });
	if (activeBan(ip) || isProxy(ip)) return reply('Go away.');
	if (!allow('vault:' + ip, 10)) return reply('Too many guesses. Come back later.');
	const hat = config.vaultCodes.get(clean(req.body?.guess, 100));
	if (!hat || !config.hats.vault.includes(hat)) return reply('Nope.');
	if (!unlocks.has(ip)) unlocks.set(ip, new Set());
	unlocks.get(ip).add(hat);
	reply(`You unlocked "${hat}"!`, hat);
});

/* ------------------------------------------------------------------ sockets */

function join(socket, { name, roomId }) {
	const ip = socket.data.ip;
	const watch = loginWatch.get(ip);
	if (watch && (watch.instances >= config.maxPerIp || Date.now() - watch.last < config.rateLimit * 5)) {
		return socket.emit('loginFail', { reason: "Don't log in too fast or too many times." });
	}
	const room = rooms.get(roomId) || createRoom(roomId, null);
	const u = {
		id: newId(), socket, ip, roomId, name,
		color: config.colors[crypto.randomInt(config.colors.length)],
		hats: [], tag: '', typing: '', level: 1, speed: 175, pitch: 50,
		pending: 0, recent: [], lastVoteAt: 0,
	};
	if (room.owner === null) room.owner = u.id;
	loginWatch.set(ip, { instances: (watch?.instances || 0) + 1, last: Date.now() });
	users.set(u.id, u);
	room.members.set(u.id, u);
	socket.data.user = u;
	socket.join('r:' + roomId);

	socket.emit('room', {
		room: roomId, you: u.id, isOwner: room.owner === u.id, isPublic: room.isPublic,
		unlocks: [...(unlocks.get(ip) || [])],
	});
	socket.emit('updateAll', {
		usersPublic: Object.fromEntries([...room.members.values()].map((m) => [m.id, publicUser(m)])),
	});
	socket.to('r:' + roomId).emit('update', { guid: u.id, userPublic: publicUser(u) });
}

io.on('connection', (socket) => {
	const ip = socket.data.ip = getIp(socket.handshake.headers, socket.handshake.address);

	const ban = activeBan(ip);
	if (ban) {
		socket.emit('ban', { reason: esc(ban.reason), end: ban.end });
		return socket.disconnect(true);
	}

	// One malformed packet must never take the process down.
	const on = (event, fn) => socket.on(event, (data) => {
		try { fn(data); } catch (e) { console.error(event, e); }
	});
	// Events that require a logged-in user of at least `level`.
	const onUser = (event, fn, level = 1) => on(event, (data) => {
		const u = socket.data.user;
		if (u && users.get(u.id) === u && u.level >= level) fn(u, data);
	});

	let pow = null;
	on('login', (data) => {
		if (socket.data.user || !isPlainObject(data)) return;
		if (typeof data.name !== 'string' || typeof data.room !== 'string') return;
		if (isProxy(ip)) return socket.emit('loginFail', { reason: 'No proxies allowed right now.' });
		if (!allow('login:' + ip, 20)) return socket.emit('loginFail', { reason: 'Too many login attempts.' });
		pow = {
			challenge: newId(16),
			expires: Date.now() + config.powChallengeExpiry,
			name: clean(data.name, config.rooms.nameLength) || 'Anonymous',
			roomId: clean(data.room, config.rooms.idLength) || 'default',
		};
		socket.emit('pow_challenge', { challenge: pow.challenge, difficulty: config.powDifficulty });
	});

	on('pow_solution', (data) => {
		const attempt = pow;
		pow = null; // single use
		if (!attempt || socket.data.user || !isPlainObject(data)) return;
		if (typeof data.nonce !== 'number' && typeof data.nonce !== 'string') return;
		if (Date.now() > attempt.expires) return socket.emit('loginFail', { reason: 'Challenge expired, try again.' });
		const hash = crypto.createHash('sha256').update(`${attempt.challenge}:${String(data.nonce).slice(0, 32)}`).digest('hex');
		if (!hash.startsWith('0'.repeat(config.powDifficulty))) {
			return socket.emit('loginFail', { reason: 'Invalid proof of work.' });
		}
		const nameBlocked = [...filters.values()].some((f) => {
			try { return f.expires > Date.now() && safeTest(f.regex, attempt.name); } catch { return false; }
		});
		if (nameBlocked) return socket.emit('loginFail', { reason: 'That name is blocked right now.' });
		join(socket, attempt);
	});

	onUser('talk', (u, data) => {
		if (!isPlainObject(data)) return;
		const text = clean(data.text);
		if (!text) return;
		let quote;
		if (isPlainObject(data.quote)) {
			const q = { name: clean(data.quote.name, config.rooms.nameLength * 2), text: clean(data.quote.text) };
			if (q.text) quote = q;
		}
		speak(u, text, () => toRoom(u, 'talk', { guid: u.id, text, quote, msgid: remember(u, text) }));
	});

	onUser('typing', (u, data) => {
		const typing = data === 1 && !shushed.has(u.ip) ? 'typing' : '';
		if (typing === u.typing) return;
		u.typing = typing;
		update(u);
	});

	onUser('command', (u, data) => {
		if (!isPlainObject(data) || typeof data.command !== 'string' || typeof data.args !== 'string') return;
		const cmd = commands.get(data.command.toLowerCase());
		if (!cmd || u.level < cmd.level || data.args.length > config.limits.message) return;
		const args = clean(data.args);
		// Moderation runs at once; speaking commands queue themselves in speak().
		if (cmd.level >= 3 || selfQueued.has(data.command.toLowerCase())) cmd.fn(u, args);
		else queue(u, () => cmd.fn(u, args));
	});

	onUser('vote', (u, data) => {
		if (!isPlainObject(data) || typeof data.poll !== 'string' || !Number.isInteger(data.vote)) return;
		const poll = rooms.get(u.roomId).polls.get(data.poll);
		if (!poll || data.vote < 0 || data.vote >= poll.optionCount) return;
		if (Date.now() - u.lastVoteAt < config.poll.voteGapMs) return;
		u.lastVoteAt = Date.now();
		toRoom(u, 'vote', { poll: data.poll, guid: u.id, vote: data.vote });
	});

	onUser('admin_data', (u) => sendAdminData(u), 3);
	onUser('admin_regex', (u, data) => { if (isPlainObject(data)) regexBan(u, data); }, 3);
	onUser('admin_unfilter', (u, id) => { filters.delete(id); sendAdminData(u); }, 3);
	onUser('admin_unban', (u, key) => {
		for (const [bannedIp, b] of bans) if (b.key === key) bans.delete(bannedIp);
		saveBans();
		sendAdminData(u);
	}, 3);

	on('disconnect', () => { if (socket.data.user) removeUser(socket.data.user); });
});

server.listen(config.port, () => {
	console.log(`BonziWORLD Core Build 9003 listening on port ${config.port}`);
	if (!config.godWords.length && !config.kingWords.length) {
		console.warn('No GOD_PASSWORDS / KING_PASSWORDS set: nobody can become staff.');
	}
});
