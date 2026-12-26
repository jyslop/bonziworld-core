// espeak voice with real phoneme timings, from lipspeak.wasm.
// lipspeak uses pthreads, so the page must be cross-origin isolated
// (see the COOP/COEP headers in server/index.js) on HTTPS or localhost.

let taskId = 0;
let tasks = new Map();

const supported = self.crossOriginIsolated === true;
if (!supported) console.warn("TTS disabled: page is not cross-origin isolated (needs COOP/COEP headers and HTTPS or localhost).");

let ttsWorker = supported ? new Worker(new URL("./lipspeakWorker.js", import.meta.url), { type: "module" }) : null;
let audioCtx = new AudioContext();
let gainNode = new GainNode(audioCtx, { gain: 1 });
gainNode.connect(audioCtx.destination);

export function setVolume(vol) {
    if (vol === 0) {
        gainNode.gain.value = 0;
    } else {
        gainNode.gain.value = 10 ** ((25 * vol + -25) / 20);
    }
}

// lip is a list of 12-byte records: uint32 time in ms, then an 8-byte,
// null-padded phoneme name. Returns [[ms, phoneme], ...] for script.js.
function parseLip(bytes) {
    let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let decoder = new TextDecoder();
    let lip = [];
    for (let i = 0; i + 12 <= bytes.length; i += 12) {
        let name = bytes.subarray(i + 4, i + 12);
        let end = name.indexOf(0);
        lip.push([view.getUint32(i, true), decoder.decode(end === -1 ? name : name.subarray(0, end))]);
    }
    return lip;
}

function play(text, options = {}, onend = () => {}, onstart = () => {}, signal = { aborted: false }) {
    if (!ttsWorker) {
        // No voice available: still let the speech bubble close.
        setTimeout(() => { if (!signal.aborted) onend(); }, 2000 + text.length * 60);
        return;
    }
    let id = taskId++;
    text = text.replace(/(.{5,}?)\1{5,}/gi, "$1$1$1$1$1"); // anti copy-paste spam
    tasks.set(id, { onstart, onend, signal });
    ttsWorker.postMessage({ id, text, options });
}

export let speak = { play };

ttsWorker?.addEventListener("message", (e) => {
    let { id, wav, lip, hz } = e.data;
    let task = tasks.get(id);
    if (!task) return;
    tasks.delete(id);
    if (task.signal.aborted) return;
    if (wav.length === 0) return task.onend();

    let buffer = audioCtx.createBuffer(1, wav.length, hz);
    buffer.copyToChannel(wav, 0);
    let source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(gainNode);
    source.addEventListener("ended", () => {
        // A stopped voice must not close the bubble that replaced it.
        if (!task.signal.aborted) task.onend();
    });
    if (audioCtx.state === "suspended") audioCtx.resume();
    source.start();
    task.onstart(source, parseLip(lip));
});
