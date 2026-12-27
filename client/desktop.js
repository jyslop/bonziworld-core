const ROLE_NAMES = { 1: "User", 2: "Blessed", 3: "Moderator", 4: "Admin" };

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

const showError = (text) => Dialog.alert({ title: "Error", text });
const showAlert = (text) => Dialog.alert({ title: "Alert", text });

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

icon_log.onclick = () => {
	let content = chat_log_content;
	let dialog = applet("log", { title: "Message Log", class: "message_log", width: 380, height: 420, x: 12, y: 70 },
		() => log_store.appendChild(content));
	if (!dialog) return;
	dialog.bodyElement.appendChild(content);
	content.scrollTop = content.scrollHeight;
};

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

const FS_CAP = 3500 * 1024;
const BAD_NAME = /[\\/:*?"<>|]/;
const SYSTEM_FILES = { "custom.css": "customCSS", "startup.js": "startupJS" };
const safeMode = new URLSearchParams(location.search).has("safe");

const userFiles = () => new Map(JSON.parse(localStorage.myStuff || "[]"));
const fileNames = () => [...Object.keys(SYSTEM_FILES), ...userFiles().keys()];
const readFile = (name) => Object.hasOwn(SYSTEM_FILES, name) ? localStorage[SYSTEM_FILES[name]] || "" : userFiles().get(name) ?? "";
const sizeOf = (text) => new Blob([text]).size;
const usedBytes = () => fileNames().reduce((sum, name) => sum + sizeOf(name) + sizeOf(readFile(name)), 0);
const announceChange = () => document.dispatchEvent(new Event("vfs"));

function writeFile(name, text) {
	let extra = fileNames().includes(name) ? sizeOf(text) - sizeOf(readFile(name)) : sizeOf(name) + sizeOf(text);
	if (extra > 0 && usedBytes() + extra > FS_CAP) return showError("My Stuff is full (3,500 KB). Delete a file or save to your computer."), false;
	try {
		if (Object.hasOwn(SYSTEM_FILES, name)) localStorage[SYSTEM_FILES[name]] = text;
		else localStorage.myStuff = JSON.stringify([...userFiles().set(name, text)]);
	} catch {
		return showError("Your browser's storage is full."), false;
	}
	if (name === "custom.css") applyCustomCSS(text);
	announceChange();
	return true;
}

function deleteFile(name) {
	if (Object.hasOwn(SYSTEM_FILES, name) || !confirm(`Delete ${name}?`)) return;
	let files = userFiles();
	files.delete(name);
	localStorage.myStuff = JSON.stringify([...files]);
	announceChange();
}

function askName(suggestion) {
	let name = prompt("File name:", suggestion)?.trim();
	if (!name) return null;
	if (BAD_NAME.test(name) || name.length > 80) return showError("Use up to 80 characters, without \\ / : * ? \" < > |"), null;
	if (fileNames().includes(name) && !confirm(`Replace ${name}?`)) return null;
	return name;
}

function download(name, text) {
	let link = el("a", { href: URL.createObjectURL(new Blob([text], { type: "text/plain" })), download: name });
	link.click();
	setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function upload(done) {
	let input = el("input", { type: "file" });
	input.onchange = async () => {
		let file = input.files[0];
		if (file.size > FS_CAP) return showError("That file is larger than 3,500 KB.");
		done(file.name, await file.text());
	};
	input.click();
}

function importFile() {
	upload((original, text) => {
		let name = askName(original);
		if (name) writeFile(name, text);
	});
}

function menuBar(menus) {
	let bar = el("div", { className: "xp_menubar" });
	for (let [title, items] of Object.entries(menus)) {
		let menu = el("details", { name: "xp_menu" }, el("summary", { textContent: title }));
		menu.append(el("div", {}, ...items.map(([label, action]) =>
			el("button", { type: "button", textContent: label, onclick: () => { menu.open = false; action(); } }))));
		menu.onfocusout = (e) => { if (!menu.contains(e.relatedTarget)) menu.open = false; };
		bar.append(menu);
	}
	return bar;
}

function openNotepad(name = null) {
	let existing = name && [...document.querySelectorAll(".notepad")].find((node) => node.dataset.file === name);
	if (existing) return existing.onpointerdown();
	let offset = document.querySelectorAll(".notepad").length * 24;
	let dialog = new Dialog({ title: "Notepad", class: "notepad", width: Math.min(520, innerWidth - 8), height: Math.min(380, innerHeight - 40), x: Math.min(90 + offset, Math.max(0, innerWidth - 528)), y: 50 + offset });
	let area = el("textarea", { spellcheck: false, wrap: "off", value: name ? readFile(name) : "" });
	let status = el("div", { className: "xp_status" });
	let saved = area.value;
	let retitle = () => {
		dialog.element.dataset.file = name ?? "";
		dialog.headerElement.firstChild.textContent = `${name ?? "Untitled"} - Notepad`;
	};
	let discard = () => area.value === saved || confirm("Discard unsaved changes?");
	let save = (target = name) => {
		target ??= askName("Untitled.txt");
		if (!target || !writeFile(target, area.value)) return;
		name = target;
		saved = area.value;
		retitle();
		status.textContent = `Saved to My Stuff.${name === "startup.js" ? " Runs next time the page loads." : ""}`;
	};
	let saveAs = () => { let target = askName(name ?? "Untitled.txt"); if (target) save(target); };
	let run = () => {
		try {
			status.textContent = `Ran. Result: ${String((0, eval)(area.value))}`.slice(0, 200);
		} catch (err) {
			status.textContent = String(err);
		}
	};
	let load = (text) => { area.value = text; area.focus(); };
	dialog.bodyElement.append(el("div", { className: "xp_app" },
		menuBar({
			File: [
				["New", () => openNotepad()],
				["Open from computer…", () => upload((_, text) => discard() && load(text))],
				["Save (Ctrl+S)", () => save()],
				["Save as…", saveAs],
				["Save to computer", () => download(name ?? "Untitled.txt", area.value)],
			],
			Edit: [["Select all", () => area.select()]],
			Run: [["Run as JavaScript (F5)", run]],
		}), area, status));
	area.onkeydown = (e) => {
		if (e.key === "F5") run();
		else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") save();
		else if (e.key === "Tab" && !e.shiftKey) area.setRangeText("\t", area.selectionStart, area.selectionEnd, "end");
		else return;
		e.preventDefault();
	};
	let close = dialog.closeElement.onclick;
	dialog.closeElement.onclick = () => { if (discard()) close(); };
	retitle();
}

const xpIcon = (name) => el("img", { src: `./img/desktop/icons/${name}.png`, alt: "", className: "xp_icon" });

icon_stuff.onclick = () => {
	let dialog = applet("stuff", { title: "My Stuff", class: "explorer", width: 660, height: 450, x: 100, y: 60 },
		() => document.removeEventListener("vfs", render));
	if (!dialog) return;
	let selected = null;
	let list = el("div", { className: "xp_files" });
	let status = el("div", { className: "xp_status" });
	let search = el("input", { type: "search", placeholder: "Search My Stuff", hidden: true, oninput: () => render() });
	let pick = (action) => () => selected ? action(selected) : showAlert("Select a file first.");
	let open = pick(openNotepad);
	let save = pick((name) => download(name, readFile(name)));
	let remove = pick((name) => Object.hasOwn(SYSTEM_FILES, name) ? showError(`${name} is a system file and can't be deleted.`) : deleteFile(name));
	let link = (icon, label, onclick) => el("button", { type: "button", onclick }, xpIcon(icon), label);
	let group = (title, ...links) => el("details", { open: true }, el("summary", { textContent: title }), el("div", {}, ...links));
	let joined = (action) => () => bonzis.has(me) ? action() : showAlert("Join a room first.");
	let side = el("aside", {},
		group("File tasks",
			link("TXT", "New text file", () => openNotepad()),
			link("Move to folder", "Add from computer", importFile),
			link("Open", "Open", open),
			link("Save", "Save to computer", save),
			link("IE Stop", "Delete", remove)),
		group("BonziWORLD",
			link("User Accounts", "Edit my Bonzi", joined(() => bonziEditorPopup())),
			link("Theme", "Edit CSS", () => openNotepad("custom.css")),
			link("Java Script", "Edit startup JS", () => openNotepad("startup.js")),
			link("System Properties", "Settings", () => openSettings()),
			link("debug", "Debug settings", () => icon_debug.click()),
			link("message_log", "Message log", () => icon_log.click()),
			link("Performance", "Make a poll", () => poll_button.click()),
			link("Lock", "Vault", joined(() => vaultPopup()))));
	let tool = (icon, label, onclick, disabled = false) => el("button", { type: "button", onclick, disabled }, xpIcon(icon), label);
	let toggleSide = () => { side.hidden = !side.hidden; };
	let toggleView = () => list.classList.toggle("tiles");
	let toggleSearch = () => { search.hidden = !search.hidden; search.value = ""; render(); search.focus(); };

	function render() {
		let names = fileNames().filter((name) => name.toLowerCase().includes(search.value.toLowerCase()));
		if (!names.includes(selected)) selected = null;
		list.textContent = "";
		for (let name of names) {
			let item = el("button", { type: "button", className: "xp_file" },
				xpIcon(name.endsWith(".js") ? "Java Script" : name.endsWith(".css") ? "Theme" : "TXT"),
				el("span", { textContent: name }));
			item.classList.toggle("selected", name === selected);
			item.onclick = (e) => {
				selected = name;
				for (let other of list.children) other.classList.toggle("selected", other === item);
				if (e.pointerType !== "mouse") openNotepad(name);
			};
			item.ondblclick = () => openNotepad(name);
			item.onkeydown = (e) => { if (e.key === "Delete") { selected = name; remove(); } };
			list.append(item);
		}
		status.textContent = `${names.length} object(s), ${(usedBytes() / 1024).toFixed(1)} KB of 3,500 KB used`;
	}

	dialog.bodyElement.append(el("div", { className: "xp_app" },
		el("div", { className: "xp_top" },
			menuBar({
				File: [["New text file", () => openNotepad()], ["Add from computer…", importFile], ["Open", open], ["Delete", remove]],
				View: [["Tiles / list", toggleView], ["Task pane", toggleSide], ["Refresh", render]],
				Help: [["About", () => showAlert("My Stuff keeps files in this browser.\nAdd ?safe to the address to skip custom CSS and startup JS.")]],
			}),
			el("img", { src: "./img/desktop/bonzi_portrait.png", alt: "" })),
		el("div", { className: "xp_toolbar" },
			tool("Setup back", "Back", null, true), tool("Up", "Up", null, true), tool("Search", "Search", toggleSearch), tool("Folder Closed", "Folders", toggleSide), tool("Icon View", "Views", toggleView), search),
		el("div", { className: "xp_address" }, el("span", { textContent: "Address" }), el("div", {}, xpIcon("my_stuff"), "C:\\My Stuff"), tool("Go", "Go", render)),
		el("div", { className: "xp_main" }, side, list), status));
	list.classList.add("tiles");
	document.addEventListener("vfs", render);
	render();
};

if (safeMode) applyCustomCSS("");
else {
	try {
		(0, eval)(localStorage.startupJS || "");
	} catch (err) {
		console.error("startup.js failed:", err);
	}
}