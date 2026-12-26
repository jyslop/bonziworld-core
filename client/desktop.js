// Core Build 9003: desktop icons and their Dialog applets, role icons, tray clock.

const ROLE_NAMES = { 1: "User", 2: "Blessed", 3: "Moderator", 4: "Admin" };

// Exactly one icon: muted wins over the staff hammer.
function roleIcon(user, locallyMuted) {
	if (locallyMuted || user.muted) {
		let img = document.createElement("img");
		img.className = "role_icon";
		img.src = "img/desktop/icons/mute.png";
		img.alt = "muted";
		img.onerror = () => img.replaceWith(el("span", { className: "role_icon", textContent: "\u{1F507}" }));
		return img;
	}
	if (user.role >= 3) return el("span", { className: "role_icon hammer", textContent: "\u{1F528}", title: ROLE_NAMES[user.role] });
	return null;
}

function el(tag, props = {}, ...children) {
	let node = Object.assign(document.createElement(tag), props);
	node.append(...children);
	return node;
}
const button = (label, onclick) => el("button", { type: "button", className: "xp-button", textContent: label, onclick });
const row = (label, ...controls) => el("div", { className: "panel_row" }, el("span", { className: "grow", textContent: label }), ...controls);

// placeholder box until the real icon files are added
for (let img of document.querySelectorAll(".desktop_icon_img img")) {
	let missing = () => { img.parentElement.classList.add("missing"); img.hidden = true; };
	img.onerror = missing;
	if (img.complete && !img.naturalWidth) missing();
}

setInterval(tick, 1000);
function tick() {
	chat_clock.textContent = new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}
tick();

// one window per applet; clicking the icon again focuses it
const openApplets = {};
function applet(key, opt, onclose = () => {}) {
	if (openApplets[key]) {
		openApplets[key].focus();
		return null;
	}
	let width = Math.min(opt.width, innerWidth - 8);
	let height = Math.min(opt.height, innerHeight - 40);
	let dialog = new Dialog({
		...opt, width, height,
		x: Math.max(0, Math.min(opt.x, innerWidth - width - 96)),
		y: Math.max(0, Math.min(opt.y, innerHeight - height - 34)),
		onclose: () => { delete openApplets[key]; onclose(); },
	});
	return (openApplets[key] = dialog);
}

/* ---- Message Log ---- */
icon_log.onclick = () => {
	let content = chat_log_content;
	let dialog = applet("log", { title: "Message Log", class: "message_log", width: 380, height: 420, x: 12, y: 70 },
		() => log_store.appendChild(content));
	if (!dialog) return;
	dialog.bodyElement.appendChild(content);
	content.scrollTop = content.scrollHeight;
};

/* ---- My Stuff ---- */
icon_stuff.onclick = () => {
	let dialog = applet("stuff", { title: "My Stuff", width: 360, height: 270, x: 120, y: 90 });
	if (!dialog) return;
	let grid = el("div", { className: "folder_grid" });
	let item = (glyph, label, onclick) => grid.append(el("button", { type: "button", onclick }, el("b", { textContent: glyph }), label));
	item("\u{1F412}", "Bonzi Editor", () => bonzis.get(me) && bonziEditorPopup());
	item("\u2699\uFE0F", "Settings", () => openSettings());
	item("\u{1F5BC}\uFE0F", "Upload an Image", () => uploadPopup());
	item("\u{1F4CA}", "Poll Creator", () => pollCreatorPopup());
	item("\u{1F512}", "The Vault", () => vaultPopup());
	for (let [glyph, label, href] of [["\u{1F4C4}", "README", "readme.html"], ["\u{1F4DD}", "Changelog", "changelog.html"]]) {
		grid.append(el("a", { href, target: "_blank" }, el("b", { textContent: glyph }), label));
	}
	dialog.bodyElement.append(grid);
};

/* ---- Debug ---- */
icon_debug.onclick = () => {
	let dialog = applet("debug", { title: "Debug", width: 330, height: 320, x: 180, y: 110 }, () => clearInterval(timer));
	if (!dialog) return;
	let status = el("div");
	let refresh = () => {
		status.innerText = `Socket: ${socket.connected ? "connected" : "disconnected"}\nMy ID: ${me}\n`
			+ `Room: ${room_id.textContent}\nUsers: ${usersPublic.size}\nViewport: ${innerWidth} x ${innerHeight}`;
	};
	let timer = setInterval(refresh, 1000);
	refresh();
	dialog.bodyElement.append(el("div", { className: "panel" },
		el("h3", { textContent: "Status" }), status,
		el("h3", { textContent: "Tools" }),
		el("div", { className: "panel_row" },
			button("Tile Bonzis", tileBonzis),
			button("Shuffle", () => { for (let b of bonzis.values()) b.shuffle(); }),
			button("Clear Log", () => { lastUser = ""; chat_log_content.textContent = ""; }),
			button("Vaporwave", () => document.body.classList.toggle("vaporwave")),
			button("Loud", () => setVolume(2)),
			button("Bless popup", () => blessedPopup()),
		)));
};

/* ---- Admin Panel ---- */
let adminData = { bans: [], filters: [] };
let adminView = null;

socket.on("admin_data", (data) => { adminData = data; adminView?.lists(); });
socket.on("admin_preview", (data) => adminView?.preview(data));
document.addEventListener("roomchange", () => adminView?.users());

const myRole = () => usersPublic.get(me)?.role || 1;

icon_admin.onclick = () => {
	let dialog = applet("admin", { title: "Admin Panel", width: 560, height: 440, x: 60, y: 40 }, () => { adminView = null; });
	if (!dialog) return;
	let panel = el("div", { className: "panel" });
	dialog.bodyElement.append(panel);
	let builtFor = 0;
	let userList = el("div"), banList = el("div"), filterList = el("div"), matches = el("div");

	function build() {
		builtFor = myRole();
		panel.textContent = "";
		if (builtFor < 3) {
			let password = el("input", { type: "password", placeholder: "Staff password" });
			let signIn = () => { cmd(`godmode ${password.value}`); password.value = ""; };
			password.onkeydown = (e) => { if (e.key === "Enter") signIn(); };
			panel.append(el("h3", { textContent: "Staff sign in" }),
				el("div", { className: "panel_row" }, password, button("Sign in", signIn)),
				el("h3", { textContent: "Room hierarchy" }), userList);
			return;
		}
		let pattern = el("input", { type: "text", placeholder: "Regex, e.g. ^bot\\d+ or free nitro", maxLength: 100, className: "grow" });
		let minutes = el("select");
		for (let [value, label] of [[0, "Kick only"], [5, "Ban 5 min"], [60, "Ban 1 hour"], [1440, "Ban 1 day"]]) {
			minutes.append(el("option", { value, textContent: label }));
		}
		minutes.value = 60;
		let send = (apply) => socket.emit("admin_regex", { pattern: pattern.value, minutes: +minutes.value, apply });
		let announce = el("input", { type: "text", placeholder: "Message to everyone", className: "grow" });
		panel.append(
			el("h3", { textContent: "Users and roles" }), userList,
			el("h3", { textContent: "Bot flood: regex ban (all rooms)" }),
			el("div", { className: "panel_row" }, pattern, minutes,
				button("Preview", () => send(false)),
				button("Apply", () => confirm(`Apply /${pattern.value}/i to every non-staff user?`) && send(true))),
			el("small", { textContent: "Matches names and recent messages. An applied filter stays live for 15 minutes." }),
			matches, filterList,
			el("h3", { textContent: "Bans" }), banList,
			el("h3", { textContent: "Announcement" }),
			el("div", { className: "panel_row" }, announce,
				button("Send", () => { if (announce.value) cmd(`announce ${announce.value}`); announce.value = ""; })),
			el("div", { className: "panel_row" }, button("Refresh", () => socket.emit("admin_data"))),
		);
		socket.emit("admin_data");
	}

	function users() {
		if (myRole() !== builtFor) build();
		userList.textContent = "";
		let level = myRole();
		let sorted = [...usersPublic].sort((a, b) => b[1].role - a[1].role);
		let group = 0;
		for (let [id, user] of sorted) {
			if (user.role !== group) {
				group = user.role;
				userList.append(el("b", { textContent: ROLE_NAMES[group] }));
			}
			let actions = [];
			if (level >= 3 && id !== me && user.role < level) {
				let reason = () => prompt("Reason?", "Spambotting");
				let ask = (command, question) => { let v = prompt(question); if (v !== null) cmd(`${command} ${id} ${v}`); };
				let why = (command) => { let r = reason(); if (r !== null) cmd(`${command} ${id} ${r}`); };
				actions.push(
					button(user.muted ? "Unshush" : "Shush", () => cmd(`shush ${id}`)),
					button("Kick", () => why("kick")),
					button("Ban 5m", () => why("tempban short")),
					button("Ban 1h", () => why("tempban long")),
					button("Rename", () => ask("nameedit", "New name")),
					button("Tag", () => ask("tagedit", "New tag")),
					button("Nuke", () => cmd(`nuke ${id}`)),
				);
				if (user.role < 2) actions.push(button("Bless", () => cmd(`bless ${id}`)));
				if (level >= 4) actions.push(button("Perm ban", () => why("ban")), button("Info", () => cmd(`info ${id}`)));
			}
			userList.append(row(user.name + (id === me ? " (you)" : ""), ...actions));
		}
	}

	function lists() {
		banList.textContent = "";
		filterList.textContent = "";
		for (let ban of adminData.bans) {
			let until = ban.end === null ? "permanent" : new Date(ban.end).toLocaleString();
			banList.append(row(`${ban.ip ?? "(hidden IP)"}: ${ban.reason} (${until})`,
				button("Unban", () => socket.emit("admin_unban", ban.key))));
		}
		if (!adminData.bans.length) banList.textContent = "No active bans.";
		for (let f of adminData.filters) {
			filterList.append(row(`Live filter /${f.pattern}/i`, button("Remove", () => socket.emit("admin_unfilter", f.id))));
		}
	}

	adminView = {
		users, lists,
		preview: (data) => { matches.textContent = `${data.total} match(es): ${data.names.join(", ")}`; },
	};
	build();
	users();
};

/* ---- small SHA-256 for the login proof of work (works on plain http too) ---- */
const sha256 = (() => {
	const K = [], H = [];
	for (let n = 2; K.length < 64; n++) {
		let prime = true;
		for (let d = 2; d * d <= n; d++) if (n % d === 0) prime = false;
		if (!prime) continue;
		if (H.length < 8) H.push((Math.sqrt(n) * 2 ** 32) | 0);
		K.push((Math.cbrt(n) * 2 ** 32) | 0);
	}
	const rot = (x, n) => (x >>> n) | (x << (32 - n));
	return (text) => {
		const bytes = [...new TextEncoder().encode(text)];
		const bits = bytes.length * 8;
		bytes.push(0x80);
		while (bytes.length % 64 !== 56) bytes.push(0);
		for (let i = 7; i >= 0; i--) bytes.push(Math.floor(bits / 2 ** (i * 8)) & 255);
		const h = [...H], w = new Array(64);
		for (let o = 0; o < bytes.length; o += 64) {
			for (let i = 0; i < 16; i++) w[i] = (bytes[o + i * 4] << 24) | (bytes[o + i * 4 + 1] << 16) | (bytes[o + i * 4 + 2] << 8) | bytes[o + i * 4 + 3];
			for (let i = 16; i < 64; i++) {
				const s0 = rot(w[i - 15], 7) ^ rot(w[i - 15], 18) ^ (w[i - 15] >>> 3);
				const s1 = rot(w[i - 2], 17) ^ rot(w[i - 2], 19) ^ (w[i - 2] >>> 10);
				w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
			}
			let [a, b, c, d, e, f, g, k] = h;
			for (let i = 0; i < 64; i++) {
				const t1 = (k + (rot(e, 6) ^ rot(e, 11) ^ rot(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + w[i]) | 0;
				const t2 = ((rot(a, 2) ^ rot(a, 13) ^ rot(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
				k = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
			}
			[a, b, c, d, e, f, g, k].forEach((v, i) => { h[i] = (h[i] + v) | 0; });
		}
		return h.map((v) => (v >>> 0).toString(16).padStart(8, "0")).join("");
	};
})();
