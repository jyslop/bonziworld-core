'use strict';

const vault = require('./vault');

const list = (name) => (process.env[name] || '').split(',').map((s) => s.trim()).filter(Boolean);

// VAULT_CODES="secretword:headphones,otherword:unicorn"
const vaultCodes = new Map(list('VAULT_CODES').map((pair) => {
	const i = pair.lastIndexOf(':');
	return [pair.slice(0, i), pair.slice(i + 1)];
}));

// Extra hats. Names already used by the vault are skipped below so they stay locked.
const extraHats = ['bieber', 'bluebowtie', 'banana', 'rock', 'mario', 'ronald', 'ronaldo', 'bart', 'kim', 'scarf',
	'glue', 'emoji', 'yellowcowboyhat', 'bluehair', 'seth', 'yellowhair', 'aquahair', 'orangepunchinggloves', 'orangeears',
	'orangetail', 'greenchefhat', 'bathbomb', 'mao', 'paintbucket', 'cat', 'idiot', 'qmark', 'sunglasses'];

module.exports = {
	port: Number(process.env.PORT) || 3000,
	// Set TRUST_PROXY=true ONLY behind your own reverse proxy (nginx, Cloudflare, Render, ...).
	trustProxy: true,
	godWords: list('GOD_PASSWORDS'),   // level 4: admin
	kingWords: list('KING_PASSWORDS'), // level 3: moderator

	rateLimit: 800,
	maxPending: 5,
	maxPerIp: 3,
	powDifficulty: 4,
	powChallengeExpiry: 60000,
	rooms: { idLength: 50, nameLength: 25 },
	limits: { message: 2500, tag: 32, reason: 200, url: 500, regex: 100, history: 100 },
	poll: { title: 1000, option: 50, minOptions: 2, maxOptions: 5, perRoom: 20, voteGapMs: 250 },

	mediaHosts: ['files.catbox.moe', 'litter.catbox.moe', 'wikipedia.org', 'upload.wikimedia.org', 'i.ibb.co'],
	videoFormats: ['.mp4', '.mov'],
	imageFormats: ['.webp', '.png', '.jpeg', '.jpg', '.gif', '.bmp', '.ico'],

	// These mirror BonziData in the client.
	colors: ['purple', 'blue', 'green', 'red', 'black', 'brown', 'yellow', 'cyan', 'pink', 'gray', 'orange'],
	blessedColors: { angel: 'blessed', glow: 'glow', noob: 'noob', gold: 'gold' },
	hats: {
		normal: ['bowtie', 'bucket', 'chain', 'elon', 'evil', 'horse', 'kamala', 'maga', 'obama', 'bfdi', 'pot', 'tophat',
			'troll', 'witch', 'wizard', 'chef', 'ushanka', 'party', 'epic', 'bush', 'clown',
			...extraHats.filter((h) => !vault.hats.includes(h))],
		holiday: ['cauldron', 'frankenstein', 'hockey', 'pumpkin', 'nopupil', 'santa', 'elf', 'decorated', 'rudolph'],
		blessed: ['dank', 'cigar', 'illuminati', 'propeller',
			...['bear', 'truck', 'don', 'silverfedora'].filter((h) => !vault.hats.includes(h))],
		vault: [...new Set(['headphones', 'unicorn', 'mustache', 'sprout', 'glitch', ...vault.hats])],
		mod: ['king', 'redking', 'scarf2', 'headphones2', 'diamondchain'],
	},
	vaultCodes,
	vaultRateLimit: 60, // guesses and clicks per minute per IP; the dialog chains need more than 10
};