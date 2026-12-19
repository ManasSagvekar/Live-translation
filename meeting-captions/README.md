# Meeting Captions, Translation & Notes

A Chrome extension that captions Google Meet, Microsoft Teams and Zoom calls in the browser, translates them live, and writes meeting notes. No bot joins the call.

It cannot hear the native Zoom or Teams desktop apps. Join from the browser.

## Install

You need Chrome 116 or newer.

1. Open `chrome://extensions` and turn on **Developer mode** (top right).
2. Click **Load unpacked** and choose the `extension` folder (not the folder above it).
3. Click the puzzle icon in the toolbar and pin **Meeting Captions**.
4. Open the extension's **Settings** and add your keys:

| Key | Needed for | Where |
| --- | --- | --- |
| Gladia | Captions and translation (default) | https://app.gladia.io |
| Deepgram | Captions with speaker labels (alternative) | https://console.deepgram.com |
| Anthropic | Meeting notes, and translation with Deepgram | https://platform.claude.com |

Gladia alone is enough for captions and translation.

5. In Settings, tick the languages you expect to hear. Keep the list short: it makes detection more accurate.

## See it work without a meeting

```
npm install
npm run demo
```

Two computer voices hold a short call on your own computer, and the extension captions it in Chrome. It needs no account, camera, microphone or second person. It speaks aloud, takes about 45 seconds, ends with `DEMO PASSED` or `DEMO FAILED`, and closes by itself. It needs Windows, for the voices.

| Option | What it does |
| --- | --- |
| `npm run demo -- --keep` | Leaves the windows open until you close them |
| `npm run demo -- --quiet` | Nearly silent |
| `npm run demo -- --check` | Hidden and nearly silent, for a quick pass or fail |

**Captions in the demo are scripted unless you give it a Gladia key.** Without one, a stand-in hears that someone is speaking and returns the next known line. That proves the audio and captions work, not the speech recognition. To use Gladia, run this in PowerShell first (it uses your Gladia minutes):

```
$env:GLADIA_KEY = "your key"
```

## Test it on a Google Meet call

You must be signed in to a Google account, and in an actual call. The address looks like `meet.google.com/abc-defg-hij`. The Google Workspace page about Meet is not a call. Public Jitsi rooms (meet.jit.si) do not start until a moderator logs in, so they do not work for automated tests.

1. Go to https://meet.google.com, start an instant meeting, and join it.
2. Join the same meeting from a phone, or a second computer, so there is someone to hear. Your own voice is not part of the tab's audio.
3. On the Meet tab, **click the Meeting Captions toolbar icon**. The side panel opens.
4. Press **Start captions**. The badge shows ON, and a caption box appears on the page.
5. Speak into the phone. Grey text is still changing. White text is final.
6. Check that you can still hear the meeting.
7. Choose a language under **Translate to**. New sentences show the original with the translation below it.
8. Press **Stop captions**, open **Notes**, and press **Generate meeting notes**.

You can also press Alt+Shift+C on the meeting tab to start and stop. Change the shortcut at `chrome://extensions/shortcuts`.

### If something is wrong

| What you see | Why, and what to do |
| --- | --- |
| "Chrome needs your permission for this tab" | Chrome allows capture only after you click the toolbar icon on that tab. Click it, then Start. |
| Connected, but no captions | Nobody but you is speaking, or the speech is in a language you did not tick. |
| Captions stopped because the tab left the meeting site | This is deliberate, so other sites are never captured. Click the icon and start again. |
| Your own voice is missing | Turn on **Caption my microphone too**. |
| Cannot connect to Deepgram | Usually the API key. Browsers hide the exact reason. |
| Notes fail with "blocks requests sent from a browser" | Some Anthropic organizations forbid this. Use a key from another organization, or a backend. |

Errors from the recorder are at `chrome://extensions` → Meeting Captions → **offscreen/offscreen.html**.

## How it works

```
Meeting tab ──tabCapture──▶ Offscreen document ──WebSocket──▶ Gladia or Deepgram
                              │  plays the audio back            │
                              │  resamples a copy to 16 kHz      │
                              ◀──────────── captions ────────────┘
                              ▼
                        Service worker ──▶ chrome.storage.local
                              │
                 ┌────────────┴────────────┐
            Side panel              Overlay on the page
                 │
                 └──▶ Claude (meeting notes)
```

```
extension/
  manifest.json
  background/background.js    Start, stop, live state, saving, message routing
  offscreen/
    audio.js                  Tab and mic capture, playback, PCM encoding
    pcm-worklet.js            Cuts the audio into 50 ms blocks
    session.js                Reconnects, timestamps, language and mic changes
    offscreen.js              Connects the parts above to the service worker
  providers/
    provider.js               The contract for a speech service
    gladia.js, deepgram.js    The two implementations
    index.js                  List of providers
  lib/                        Settings, languages, transcript storage, export, Claude
  sidepanel/  content/  options/
  vendor/anthropic.js         Anthropic SDK, bundled because extensions cannot load remote code
```

**Permissions.** `tabCapture` and `offscreen` capture audio, `sidePanel` shows the panel, `storage` keeps settings and transcripts, and `activeTab` limits access to tabs where you click the icon. `scripting` is the one addition to the original brief: it puts the caption box on the meeting page without asking for permanent access to any website.

**Microphone.** It is a separate audio channel, so you are always labelled "You". It keeps listening when you mute yourself in the meeting, so turn it off in the panel if you want privacy. A second channel is billed as extra audio time.

**Adding a provider.** Implement the contract in `providers/provider.js`, add it to `providers/index.js`, then add its key to `lib/settings.js` and the settings page, and its address to `connect-src` in `manifest.json`.

## Before you publish it

Each user currently enters their own keys, stored unencrypted in their Chrome profile unless they turn off **Remember my API keys**. That suits personal use. Do not ship an extension with your own keys inside: anyone can extract them. Run a small backend that creates Gladia sessions and calls Claude, and point `endpoints` in `lib/settings.js` at it, and add its address to `connect-src` in `manifest.json`. Gladia suits this well, because its session URL already carries a temporary token.

Many places require everyone's consent before a conversation is transcribed. Tell participants.

[SECURITY.md](SECURITY.md) lists the attacks tried, the fixes, and the risks that remain.

## Development

```
npm install
npm run demo -- --check         # two-person call in real Chrome, about 35 s
npm test                        # logic, under a second
npm run test:e2e                # real Chrome against stand-in services, about 20 s
node test/e2e.mjs deepgram      # the same for Deepgram
npm run test:security           # attacks it in real Chrome, about a minute
node test/shipped.mjs           # shipped version against the real services, with a made-up key
npm run build:vendor            # after upgrading the Anthropic SDK
```

The Chrome test uses a throwaway profile and plays a very quiet tone. Set `CHROME` if Chrome is not in the default Windows location.

`session.js`, `providers/` and `lib/claude.js` do not use Chrome extension APIs, so a later Electron or Tauri app can reuse them with its own audio source in place of `audio.js`.
