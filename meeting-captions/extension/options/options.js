import { loadSettings, saveSettings } from "../lib/settings.js";
import { SPOKEN_LANGUAGES, byName } from "../lib/languages.js";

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
  for (const node of document.querySelectorAll("[data-provider]")) node.hidden = node.dataset.provider !== settings.provider;
  $("spoken-note").textContent = settings.spokenLanguages.length
    ? ""
    : settings.provider === "gladia"
      ? "With nothing selected, Gladia detects one language at the start and keeps it."
      : "With nothing selected, Deepgram listens for every language it supports.";
}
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
