import { loadSettings, saveSettings } from "../lib/settings.js";
import { SPOKEN_LANGUAGES, byName } from "../lib/languages.js";
import { CHROME_SPEECH_LANGUAGES } from "../lib/on-device.js";
import { WhisperEngine } from "../lib/whisper-engine.js";

const $ = (id) => document.getElementById(id);
const settings = await loadSettings();
const save = (patch) => {
  Object.assign(settings, patch);
  render();
  return saveSettings(patch);
};

for (const id of ["gladiaKey", "deepgramKey", "anthropicKey", "notesModel", "translationModel"]) {
  $(id).value = settings[id];
  $(id).onchange = () => save({ [id]: $(id).value.trim() });
}
$("identifySpeakers").checked = settings.identifySpeakers;
$("identifySpeakers").onchange = () => save({ identifySpeakers: $("identifySpeakers").checked });
$("rememberKeys").checked = settings.rememberKeys;
$("rememberKeys").onchange = () => save({ rememberKeys: $("rememberKeys").checked });
$("translator").checked = settings.translator === "claude";
$("translator").onchange = () => save({ translator: $("translator").checked ? "claude" : "auto" });
for (const radio of document.getElementsByName("provider")) {
  radio.checked = radio.value === settings.provider;
  radio.onchange = () => save({ provider: radio.value });
}
$("speechLanguage").append(new Option("Detect automatically", "auto"));
for (const { code, name } of byName(CHROME_SPEECH_LANGUAGES)) $("speechLanguage").append(new Option(name, code));
for (const id of ["speechLanguage", "whisperModel"]) {
  $(id).value = settings[id];
  $(id).onchange = () => save({ [id]: $(id).value });
}
for (const { code, name } of byName(SPOKEN_LANGUAGES)) {
  const box = Object.assign(document.createElement("input"), {
    type: "checkbox",
    checked: settings.spokenLanguages.includes(code),
    onchange: () =>
      save({ spokenLanguages: box.checked ? [...settings.spokenLanguages, code] : settings.spokenLanguages.filter((c) => c !== code) }),
  });
  const label = document.createElement("label");
  label.className = "check";
  label.append(box, name);
  $("spoken").append(label);
}

function render() {
  for (const node of document.querySelectorAll("[data-provider]")) node.hidden = !node.dataset.provider.split(" ").includes(settings.provider);
  renderWhisper();
  $("spoken-note").textContent = settings.spokenLanguages.length
    ? ""
    : {
        gladia: "With nothing selected, Gladia detects one language at the start and keeps it.",
        deepgram: "With nothing selected, Deepgram listens for every language it supports.",
        whisper: "With nothing selected, Whisper considers every language it knows, and guesses wrong more often.",
      }[settings.provider] ?? "";
}

let whisper = null; // the download in progress
function renderWhisper() {
  if (whisper) return;
  const ready = settings.whisperDownloaded[settings.whisperModel];
  $("whisper-download").textContent = ready ? "Test speed" : "Download Whisper";
  $("whisper-state").textContent = ready ? "Downloaded." : "Needed once. It comes from huggingface.co.";
}
$("whisper-download").onclick = async () => {
  if (whisper) {
    whisper.close();
    return;
  }
  const model = settings.whisperModel;
  whisper = new WhisperEngine();
  $("whisperModel").disabled = true;
  $("whisper-download").textContent = "Cancel";
  $("whisper-state").textContent = "Starting…";
  let result;
  try {
    const { graphics, seconds } = await whisper.load(model, ({ loaded, total }) => {
      $("whisper-state").textContent = loaded < total ? `Loading: ${Math.round(loaded / 1e6)} of ${Math.round(total / 1e6)} MB` : "Preparing the graphics card…";
    });
    await save({ whisperDownloaded: { ...settings.whisperDownloaded, [model]: true } });
    result = `Ready. One sentence takes about ${seconds.toFixed(1)} s on your ${graphics} graphics.`;
    if (seconds > 3) {
      result +=
        " That is too slow for live captions. If this computer has a second, faster graphics card, open Windows Settings > System > Display > Graphics, " +
        "choose Google Chrome, set it to High performance and restart Chrome. Otherwise use the faster version.";
    }
  } catch (error) {
    result = whisper.worker ? `Whisper did not load: ${error.message}` : "Cancelled.";
  }
  whisper.close();
  whisper = null;
  $("whisperModel").disabled = false;
  renderWhisper();
  $("whisper-state").textContent = result;
};
render();

async function renderMic() {
  const { state } = await navigator.permissions.query({ name: "microphone" });
  $("allow-mic").hidden = state === "granted";
  $("mic-state").textContent = {
    granted: "Allowed. Turn on “Caption my microphone too” in the side panel.",
    denied: "Blocked. Click the icon to the left of the address bar, allow the microphone, then reload this page.",
    prompt: "Not allowed yet.",
  }[state];
}
$("allow-mic").onclick = async () => {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => track.stop());
  } catch (error) {
    if (error.name === "NotFoundError") {
      $("mic-state").textContent = "No microphone was found.";
      return;
    }
  }
  renderMic();
};
renderMic();
